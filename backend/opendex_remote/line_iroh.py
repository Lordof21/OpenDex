"""The wireless line: iroh (QUIC over UDP) straight from phone to PC in the same network. No relay,
no lookup service, no name server. Both ends prove their endpoint id, so the proofs stay empty."""
from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import TYPE_CHECKING, Any

import iroh
from iroh import IrohError

from . import protocol
from .line_tcp import FAREWELL_S, WAITING, Channel, greet
from .protocol import Problem

if TYPE_CHECKING:
    from .app import Remote

log = logging.getLogger(__name__)

CHUNK = 64 * 1024
MOST_BESIDE = 4             # channels of one phone beside its first
MOST_HELD = 64              # frames that nobody has taken yet; the line then waits


class IrohReader:
    def __init__(self, stream: iroh.RecvStream) -> None:
        self._stream = stream
        self._held = bytearray()
        self._reading: asyncio.Future[bytes] | None = None
        self._over = False

    async def readexactly(self, size: int) -> bytes:
        while len(self._held) < size:
            chunk = b"" if self._over else await self._next()
            if not chunk:
                raise asyncio.IncompleteReadError(bytes(self._held), size)
            self._held += chunk
        data = bytes(self._held[:size])
        del self._held[:size]
        return data

    async def _next(self) -> bytes:
        self._reading = asyncio.ensure_future(self._stream.read(CHUNK))
        try:
            return await self._reading
        except IrohError:
            return b""
        except asyncio.CancelledError:
            if self._over:                     # `stop`, and not somebody who gave up on us
                return b""
            raise

    def stop(self) -> None:
        self._over = True
        if self._reading is not None:
            self._reading.cancel()


SEND_OUT_S = 5.0        # for what a channel has still to say when it ends


class IrohWriter:
    """Telling does not wait; what was told leaves in order."""

    def __init__(self, stream: iroh.SendStream, reader: IrohReader) -> None:
        self._stream = stream
        self._reader = reader
        self._waiting: asyncio.Queue[bytes | None] = asyncio.Queue()
        self._ended = False
        self.sending = asyncio.create_task(self._send())

    async def _send(self) -> None:
        with contextlib.suppress(IrohError):   # the phone is gone, which the reader notices too
            while (data := await self._waiting.get()) is not None:
                await self._stream.write_all(data)
                self._waiting.task_done()
            await self._stream.finish()

    def write(self, data: bytes) -> None:
        if not self._ended:
            self._waiting.put_nowait(data)

    async def drain(self) -> None:
        """The phone says how much may be on its way: it opens a small window (IrohWire.kt)."""
        all_out = asyncio.ensure_future(self._waiting.join())
        await asyncio.wait((all_out, self.sending), return_when=asyncio.FIRST_COMPLETED)
        if not all_out.done():
            all_out.cancel()
            raise ConnectionResetError

    def write_eof(self) -> None:
        if not self._ended:
            self._ended = True
            self._waiting.put_nowait(None)

    def close(self) -> None:
        self.write_eof()
        self._reader.stop()


class IrohChannel(Channel):
    """A stream of a phone's connection. On `control` its datagrams come out of the same `read`."""

    line = "wifi"

    def __init__(self, connection: iroh.Connection, stream: iroh.BiStream, port: int) -> None:
        reader = IrohReader(stream.recv())
        self.writer = IrohWriter(stream.send(), reader)
        super().__init__(reader, self.writer, port)
        self.endpoint = connection.remote_id().to_bytes().hex()
        self._connection = connection
        self._frames: asyncio.Queue[tuple[int, bytes] | None | Problem] = asyncio.Queue(MOST_HELD)
        self._pumps: list[asyncio.Task[None]] = []

    def wave(self, frame: bytes) -> None:
        kind, body = frame[:1], frame[protocol.HEAD_SIZE:]
        with contextlib.suppress(IrohError):
            self._connection.send_datagram(kind + body)

    async def read(self) -> tuple[int, bytes] | None:
        if self.kind != "control":
            return await super().read()
        if not self._pumps:
            self._pumps = [
                asyncio.create_task(self._stream()), asyncio.create_task(self._datagrams()),
            ]
        frame = await self._frames.get()
        if isinstance(frame, Problem):
            raise frame
        return frame

    async def _stream(self) -> None:
        end = None
        try:
            while (frame := await super().read()) is not None:
                await self._frames.put(frame)
        except Problem as problem:
            end = problem
        await self._frames.put(end)

    async def _datagrams(self) -> None:
        """Motion and heartbeats. What does not fit is dropped: the next one says it all again."""
        with contextlib.suppress(IrohError):
            while packet := await self._connection.read_datagram():
                if packet[0] in (protocol.MOTION, protocol.BEAT) and not self._frames.full():
                    self._frames.put_nowait((packet[0], packet[1:]))

    def end(self) -> None:
        self.close()
        for pump in self._pumps:
            pump.cancel()


class IrohLine:
    """Open while a phone is paired or being paired."""

    def __init__(self, remote: Remote) -> None:
        self._remote = remote
        self._endpoint: iroh.Endpoint | None = None
        self._opening = asyncio.Lock()
        self._tasks: set[asyncio.Task[Any]] = set()
        self.id = iroh.SecretKey.from_bytes(remote.store.secret).public().to_bytes().hex()
        self.port = 0
        self.stranger = iroh.SecretKey.generate().public().to_bytes().hex()   # nobody's

    async def start(self) -> bool:
        """False when Windows gives no UDP port; phones on a cable do not need one."""
        async with self._opening:
            if self._endpoint is not None:
                return True
            for port in (protocol.UDP_PORT, 0):
                try:
                    self._endpoint = await self._bind(port)
                except IrohError as error:
                    log.warning("UDP port %d: %s", port, error.kind().name)
                    continue
                self.port = int(self._endpoint.bound_sockets()[0].rpartition(":")[2])
                self._spawn(self._accept(self._endpoint))
                return True
            return False

    async def _bind(self, port: int) -> iroh.Endpoint:
        builder = iroh.EndpointBuilder()       # type: ignore[no-untyped-call]
        builder.apply_minimal()
        builder.relay_mode(iroh.RelayMode.disabled())
        # iroh would otherwise be content with a key exchange that a quantum computer breaks later.
        builder.key_exchange(iroh.KeyExchange.REQUIRE_POST_QUANTUM)
        builder.secret_key(self._remote.store.secret)
        builder.alpns([protocol.ALPN.encode()])
        builder.bind_addr(f"0.0.0.0:{port}")
        return await builder.bind()

    async def stop(self) -> None:
        async with self._opening:
            if self._endpoint is not None:
                await self._endpoint.close()
                self._endpoint = None
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    async def network_changed(self) -> None:
        if self._endpoint is not None:
            await self._endpoint.network_change()

    async def knock(self, endpoint: str, addresses: list[str], seconds: float, wanted: bool = False) -> bool:
        """Calls the phone (knock.py). True: its app has heard it. That ends the call; the line is always the phone's own."""
        if self._endpoint is None:
            return False
        phone = iroh.EndpointId.from_bytes(bytes.fromhex(endpoint))
        there = iroh.EndpointAddr(phone, None, addresses)
        with contextlib.suppress(IrohError, TimeoutError):
            async with asyncio.timeout(seconds):
                connection = await self._endpoint.connect(there, (protocol.WANTED_ALPN if wanted else protocol.ALPN).encode())
                connection.close(0, b"")
                return True
        return False

    def _spawn(self, work: Any) -> None:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _accept(self, endpoint: iroh.Endpoint) -> None:
        waiting: set[asyncio.Task[Any]] = set()
        while (incoming := await endpoint.accept_next()) is not None:
            if len(waiting) >= WAITING:
                await incoming.ignore()
                continue
            task = asyncio.create_task(self._greet(incoming))
            waiting.add(task)
            task.add_done_callback(waiting.discard)

    async def _greet(self, incoming: iroh.Incoming) -> None:
        """A stranger gets no answer, not even a reason."""
        try:
            async with asyncio.timeout(protocol.GREETING_MS / 1_000):
                connection = await (await incoming.accept()).connect()
        except (IrohError, TimeoutError):
            return
        caller = connection.remote_id().to_bytes().hex()
        if self._remote.store.find_by_endpoint(caller) is None and not self._remote.qr.is_open:
            connection.close(0, b"")
            return
        self._spawn(self._serve(connection))

    async def _serve(self, connection: iroh.Connection) -> None:
        """Every stream is a channel, and the connection ends with its first one."""
        try:
            async with asyncio.timeout(protocol.GREETING_MS / 1_000):
                stream = await connection.accept_bi()
            beside = asyncio.create_task(self._beside(connection))
            try:
                await self._channel(connection, stream)
            finally:
                beside.cancel()
                await asyncio.gather(beside, return_exceptions=True)
            # The last words are on their way: whoever closes first throws them away.
            with contextlib.suppress(TimeoutError):
                async with asyncio.timeout(FAREWELL_S):
                    await connection.closed()
        except (IrohError, TimeoutError):
            return
        finally:
            connection.close(0, b"")

    async def _beside(self, connection: iroh.Connection) -> None:
        """What comes while the first channel stands: a file, a picture."""
        channels: set[asyncio.Task[None]] = set()
        try:
            while stream := await connection.accept_bi():
                if len(channels) == MOST_BESIDE:
                    continue
                task = asyncio.create_task(self._channel(connection, stream))
                channels.add(task)
                task.add_done_callback(channels.discard)
        except IrohError:
            return                             # the line is gone, and the first channel says so
        finally:
            for task in channels:
                task.cancel()
            await asyncio.gather(*channels, return_exceptions=True)

    async def _channel(self, connection: iroh.Connection, stream: iroh.BiStream) -> None:
        channel = IrohChannel(connection, stream, self.port)
        try:
            async with asyncio.timeout(protocol.GREETING_MS / 1_000):
                caller = await greet(channel, self._remote)
            if caller.phone is None:
                await self._remote.qr.serve(channel, caller.hello)
            else:
                await self._remote.serve(channel, caller.phone, caller.hello)
        except (Problem, TimeoutError) as problem:
            log.info("a wireless connection was turned away: %s", problem)
        finally:
            channel.end()
            await asyncio.wait((channel.writer.sending,), timeout=SEND_OUT_S)
            channel.writer.sending.cancel()    # a jammed line would hold it for half a minute
