"""The USB line: three ports on 127.0.0.1 that `adb reverse` carries to the phone, and the PC's
side of the handshake."""
from __future__ import annotations

import asyncio
import logging
import socket
from typing import TYPE_CHECKING, Any, NamedTuple, Protocol

from . import protocol
from .local_api import HostChannel, host_key
from .protocol import Problem
from .session import may_talk

if TYPE_CHECKING:
    from .app import Remote
    from .store import Phone

log = logging.getLogger(__name__)

WAITING = 8                 # connections that have not proven anything yet
WRONG_PROOF_S = 0.5
FAREWELL_S = 1.0
SEND_BUFFER = 256 * 1024    # a picture that waits in here is an old picture


class Writer(Protocol):
    """All that is needed of asyncio.StreamWriter."""

    def write(self, data: bytes, /) -> None: ...
    async def drain(self) -> None: ...
    def write_eof(self) -> None: ...
    def close(self) -> None: ...


class Channel:
    """One connection of a phone. `kind` is None until the handshake is over."""

    line = "usb"
    endpoint: str | None = None                # the caller, where the line itself has proven it

    def __init__(self, reader: protocol.Reader, writer: Writer, port: int) -> None:
        self._reader = reader
        self._writer = writer
        self.port = port
        self.kind: str | None = None
        self._told_all = False

    async def read(self) -> tuple[int, bytes] | None:
        return await protocol.read_frame(self._reader, self.kind)

    def tell(self, name: str, /, **fields: Any) -> None:
        """A JSON message; does not wait. After `close` or `farewell` it goes nowhere."""
        if not self._told_all:
            self._writer.write(protocol.encode_json({"t": name, **fields}))

    def picture(self, slot: str, data: bytes, form: str = "png") -> None:
        if not self._told_all:
            self._writer.write(protocol.image(slot, form, data))

    async def push(self, frame: bytes) -> None:
        """Returns when the line has room for the next one. Raises OSError without a phone."""
        self._writer.write(frame)
        await self._writer.drain()

    def wave(self, frame: bytes) -> None:
        """Something that the next one makes worthless: on some lines it may get lost."""
        if not self._told_all:
            self._writer.write(frame)

    def close(self) -> None:
        """What was told before still leaves."""
        self._writer.close()

    def farewell(self) -> None:
        """Nothing more is told, and the other side hangs up once it has read the rest. Closing
        right away would lose its last words: a packet of the phone that is still on its way would
        make Windows reset the connection, and a phone throws away what it had not read by then."""
        self._told_all = True
        try:
            self._writer.write_eof()
        except OSError:                        # it was the phone that left
            self._writer.close()
        else:
            asyncio.get_running_loop().call_later(FAREWELL_S, self._writer.close)


class TcpLine:
    def __init__(self, remote: Remote) -> None:
        self._remote = remote
        self._servers: list[asyncio.Server] = []
        self._waiting = 0
        self._tasks: set[asyncio.Task[Any]] = set()

    async def start(self) -> None:
        """Raises OSError when not even one port is free."""
        for port in protocol.TCP_PORTS:
            try:
                self._servers.append(await asyncio.start_server(self._accept, "127.0.0.1", port))
            except OSError as error:
                log.warning("port %d is taken: %s", port, error.errno)
        if not self._servers:
            raise OSError("no free port")

    def stop(self) -> None:
        for server in self._servers:
            server.close()

    async def drop(self) -> None:
        """Ends what is still open: half a handshake, the backend's channel."""
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    async def _accept(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        task = asyncio.current_task()
        assert task is not None
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        if self._waiting >= WAITING:
            writer.close()
            return
        writer.transport.set_write_buffer_limits(0)            # `push` counts on it
        connection = writer.get_extra_info("socket")
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, SEND_BUFFER)
        # asyncio does this only for a socket that names its protocol; one accepted on Windows says 0.
        connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        channel = Channel(reader, writer, writer.get_extra_info("sockname")[1])
        self._waiting += 1
        try:
            async with asyncio.timeout(protocol.GREETING_MS / 1_000):
                caller = await greet(channel, self._remote)
        except (Problem, TimeoutError) as problem:
            code = problem.code if isinstance(problem, Problem) else "timeout"
            log.info("a connection was turned away: %s", code)
            if code == "bad_proof":
                await asyncio.sleep(WRONG_PROOF_S)
            return
        finally:
            self._waiting -= 1
            if channel.kind is None:
                channel.close()
        if caller.phone is None:
            await HostChannel(self._remote, channel).run()
        else:
            await self._remote.serve(channel, caller.phone, caller.hello)


class Caller(NamedTuple):
    """`phone` is None for OpenDeX's backend, and for a phone that wants to be paired."""

    phone: Phone | None
    hello: dict[str, Any]


async def greet(channel: Channel, remote: Remote) -> Caller:
    """The four messages up to `ready`, which whoever serves the channel sends. A caller that is
    turned away gets a `refused` where the protocol allows one, and here a Problem is raised."""
    hello = await _expect(channel, "hello")
    kind = hello["ch"]
    phone, key = None, None
    if kind == "host" and channel.endpoint is None:
        key = host_key() if hello["phone"] == protocol.HOST else None
    elif kind in ("control", "file", "video") or kind == "adb" and channel.endpoint is not None:
        phone = remote.store.find(hello["phone"])
        if phone and channel.endpoint in (None, phone.endpoint):
            key = phone.key
    elif kind == "pair" and channel.endpoint is not None:
        key = b""                              # there is none yet, and here nobody asks for one
    else:
        raise Problem("bad_message")
    if key is None:
        raise _refuse(channel, "unknown_phone")
    if phone and remote.is_full(phone):
        raise _refuse(channel, "busy")
    ours, theirs = protocol.nonce(), hello["nonce"]
    proven = channel.endpoint is not None      # then both proofs are empty
    proof = "" if proven else protocol.proof("pc", key, theirs, ours, channel.port, kind)
    channel.tell(
        "challenge", proto=protocol.PROTO, proto_min=protocol.PROTO_MIN, pc=remote.store.pc,
        nonce=ours, proof=proof,
    )
    auth = await _expect(channel, "auth")
    if not proven and not protocol.verify(
        auth["proof"], "phone", key, ours, theirs, channel.port, kind
    ):
        raise Problem("bad_proof")
    code = may_talk(hello)
    if code is not None:
        refused = _refuse(channel, code, need="app" if code == "proto_app_old" else "pc")
        if phone and code == "proto_app_old":
            await _last_wish(channel, remote, phone)
        raise refused
    channel.kind = kind
    return Caller(phone, hello)


async def _expect(channel: Channel, name: str) -> dict[str, Any]:
    frame = await channel.read()
    if frame is None:
        raise Problem("lost")
    message = protocol.check(protocol.decode_json(frame[1]))
    if message is None or message["t"] != name:
        raise Problem("bad_message")
    return message


async def _last_wish(channel: Channel, remote: Remote, phone: Phone) -> None:
    """An app that is too old may still ask to be updated, for as long as a handshake may take."""
    wish = await _expect(channel, "update.ask")
    result: dict[str, Any] = {"ok": True}
    try:
        await remote.backend.ask_update(phone.id)
    except Problem as problem:
        result = {"ok": False, "code": problem.code}
    channel.tell("result", rid=wish["rid"], **result)


def _refuse(channel: Channel, code: str, **more: str) -> Problem:
    channel.tell("refused", code=code, **more)
    return Problem(code)
