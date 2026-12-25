"""The backend's only way to the remote control process (backend/opendex_remote): its channel `host` on 127.0.0.1.

That process belongs to the user's session and outlives OpenDeX, so it may be there or not; `remote_off` is an ordinary
answer. Whoever has never paired a phone never causes a connection attempt.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import AsyncIterator, Callable
from typing import Any

from opendex_remote import protocol
from opendex_remote.store import paired_phones

from ..events import cancel_and_wait

log = logging.getLogger(__name__)

# Windows needs two seconds to say that nobody listens on a port of its own; whoever does listen answers at once.
PORT_TIMEOUT_S = 0.3
RETRY_S = (1.0, 2.0, 5.0, 10.0)
EXPECT_S = 240.0             # a code lives for two minutes, and so does the question that its phone raises


class RemoteError(Exception):
    """`remote_off`, `timeout`, or the name that the process itself answered with."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class RemoteLine:
    """One proven connection. Answers may arrive in any order; a pairing lives and dies with it."""

    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, port: int,
                 on_news: Callable[[dict[str, Any]], None]) -> None:
        self._reader, self._writer, self._on_news = reader, writer, on_news
        self.port = port
        self._rid = 0
        self._waiting: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self.reading = asyncio.create_task(self._read(), name="remote-control-line")

    async def ask(self, work: str, *, timeout_s: float = 5.0, **fields: Any) -> dict[str, Any]:
        if self.reading.done():
            raise RemoteError("remote_off")
        self._rid += 1
        rid = self._rid
        answer = self._waiting[rid] = asyncio.get_running_loop().create_future()
        try:
            self._writer.write(protocol.encode_json({"t": work, "rid": rid, **fields}))
            result = await asyncio.wait_for(answer, timeout_s)
        except asyncio.TimeoutError:
            raise RemoteError("timeout") from None
        finally:
            del self._waiting[rid]
        if result.get("ok") is not True:
            raise RemoteError(str(result.get("code")))
        return result.get("data") or {}

    async def _read(self) -> None:
        try:
            while (frame := await protocol.read_frame(self._reader, "host")) is not None:
                message = protocol.decode_json(frame[1])
                if message["t"] != "result":
                    self._on_news(message)
                elif (answer := self._waiting.get(message.get("rid", 0))) and not answer.done():
                    answer.set_result(message)
        except protocol.Problem as problem:
            log.warning("[Remote] the control process sent something unreadable: %s", problem.code)
        finally:
            self._writer.close()
            for answer in self._waiting.values():
                if not answer.done():
                    answer.set_exception(RemoteError("remote_off"))

    async def close(self) -> None:
        await cancel_and_wait(self.reading)


class RemoteClient:
    def __init__(self, token: Callable[[], str]) -> None:
        self._token = token
        self._line: RemoteLine | None = None      # the watching one
        self._watching: asyncio.Task | None = None
        self._wake = asyncio.Event()
        self._expecting = 0.0                      # until when a phone may come by QR (time.monotonic)
        self._on_change: Callable[[], None] = lambda: None
        self.on_picked: Callable[[str, list[str]], None] = lambda _pick, _paths: None
        self.status: dict[str, Any] | None = None  # None: the process is not running, or nobody is paired

    @property
    def ports(self) -> tuple[int, ...]:
        """In the order in which they are worth trying: another program may hold the first one."""
        known = self._line.port if self._line else None
        return tuple(sorted(protocol.TCP_PORTS, key=lambda port: port != known))

    def paired(self) -> frozenset[str]:
        return paired_phones()

    async def pair_by_qr(self) -> dict[str, Any]:
        """`url` and `seconds` of a new QR code. The first phone is not in the file yet, so the status that announces it needs
        a reason of its own to be followed."""
        self._expecting = time.monotonic() + EXPECT_S
        self.look_again()
        return await self.call("pair.qr")

    # --- asking ---

    async def call(self, work: str, *, timeout_s: float = 5.0, **fields: Any) -> dict[str, Any]:
        async with self.line() as line:
            return await line.ask(work, timeout_s=timeout_s, **fields)

    @contextlib.asynccontextmanager
    async def line(self) -> AsyncIterator[RemoteLine]:
        """The open line when there is one, otherwise one for this block alone."""
        if self._line is not None and not self._line.reading.done():
            yield self._line
            return
        line = await self._dial(lambda _news: None)
        try:
            yield line
        finally:
            await line.close()

    async def _dial(self, on_news: Callable[[dict[str, Any]], None]) -> RemoteLine:
        for port in protocol.TCP_PORTS:
            try:
                async with asyncio.timeout(PORT_TIMEOUT_S):
                    reader, writer = await asyncio.open_connection("127.0.0.1", port)
            except (OSError, TimeoutError):
                continue
            try:
                async with asyncio.timeout(protocol.GREETING_MS / 1000):
                    await self._greet(reader, writer, port)
                return RemoteLine(reader, writer, port, on_news)
            except (protocol.Problem, OSError, TimeoutError, KeyError):   # another program, or a process that cannot read our token
                writer.close()
        raise RemoteError("remote_off")

    async def _greet(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, port: int) -> None:
        """The phone's half of the handshake, with the API token as the key. The process proves itself first."""
        key, ours = self._token().encode(), protocol.nonce()

        async def hear(name: str) -> dict[str, Any]:
            frame = await protocol.read_frame(reader)
            message = protocol.decode_json(frame[1]) if frame else {}
            if message.get("t") != name:
                raise protocol.Problem("bad_frame")
            return message

        writer.write(protocol.encode_json({
            "t": "hello", "proto": protocol.PROTO, "proto_min": protocol.PROTO_MIN, "app": 0, "phone": protocol.HOST,
            "ch": "host", "nonce": ours,
        }))
        challenge = await hear("challenge")
        theirs = str(challenge["nonce"])
        if not protocol.verify(str(challenge["proof"]), "pc", key, ours, theirs, port, "host"):
            raise protocol.Problem("bad_proof")
        writer.write(protocol.encode_json({"t": "auth", "proof": protocol.proof("phone", key, theirs, ours, port, "host")}))
        await hear("ready")

    # --- watching ---

    def watch(self, on_change: Callable[[], None]) -> None:
        """Keeps `status` current while a phone is paired; `on_change` follows every change of it."""
        self._on_change = on_change
        self._watching = asyncio.create_task(self._watch(), name="remote-control-watch")

    def look_again(self) -> None:
        """A phone was paired just now, or the process was started: do not wait for the next attempt."""
        self._wake.set()

    async def stop(self) -> None:
        await cancel_and_wait(self._watching)
        if self._line is not None:
            await self._line.close()

    async def _watch(self) -> None:
        failures = 0
        while True:
            self._wake.clear()
            if not self.paired() and time.monotonic() > self._expecting:
                await self._wake.wait()
                continue
            try:
                self._line = await self._dial(self._hear)
                self._set(await self._line.ask("watch"))
                failures = 0
                await asyncio.wait([self._line.reading])
            except RemoteError as problem:
                if failures == 0:
                    log.info("[Remote] the control process does not answer: %s", problem.code)
            finally:
                if self._line is not None:
                    await self._line.close()
                    self._line = None
            self._set(None)
            pause = RETRY_S[min(failures, len(RETRY_S) - 1)]
            failures += 1
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._wake.wait(), pause)

    def _hear(self, message: dict[str, Any]) -> None:
        if message["t"] == "status":
            self._set({name: value for name, value in message.items() if name != "t"})
        elif message["t"] == "pick.result":
            self.on_picked(message["pick"], message["paths"])

    def _set(self, status: dict[str, Any] | None) -> None:
        if status != self.status:
            self.status = status
            self._on_change()
