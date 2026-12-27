"""adb inside the phone app's wireless line, so that the phone's windows are encrypted on their way too.

adb connects to a port of this PC. The phone's app has a connection of its own open for it, beside
the one of the touchpad, and carries the bytes to the phone's own adbd. adb still proves its key to
adbd: this line replaces the network between the two, not the permission.
"""
from __future__ import annotations

import asyncio
import logging
import socket
import time
from typing import TYPE_CHECKING, Any, NamedTuple

from . import protocol

if TYPE_CHECKING:
    from .app import Remote
    from .line_tcp import Channel
    from .store import Phone

log = logging.getLogger(__name__)

Ends = tuple[asyncio.StreamReader, asyncio.StreamWriter]


class Door(NamedTuple):
    """Open for one phone. `adb_port`: where adbd listens on the phone."""

    server: asyncio.Server
    port: int
    adb_port: int


class Tunnel:
    def __init__(self, remote: Remote) -> None:
        self._remote = remote
        self._doors: dict[str, Door] = {}                       # by the phone's number
        self._ready: dict[str, asyncio.Future[Ends]] = {}       # phones that wait for adb
        self._in_use: dict[str, int] = {}
        self._heard: dict[str, float] = {}
        self._is_off = False                   # OpenDeX is closed, so the phone need not say that it is connected
        self._serving: dict[str, set[asyncio.Task[Any]]] = {}   # adb's connections, also those in use

    def port_of(self, phone: Phone) -> int | None:
        door = self._doors.get(phone.id)
        return door.port if door else None

    def is_here(self, phone: Phone) -> bool:
        return phone.id in self._ready or phone.id in self._in_use

    def misses(self, phone: Phone) -> bool:
        return phone.id in self._doors and not self.is_here(phone)

    def missed_port(self, phone: Phone) -> int | None:
        """Where adbd listens on a phone that adb waits for."""
        return self._doors[phone.id].adb_port if self.misses(phone) else None

    async def open(self, phone: Phone, adb_port: int) -> int:
        """The port for adb. Raises OSError when none is free."""
        self._is_off = False
        door = self._doors.get(phone.id)
        if door is None:
            server, port = await self._listen(phone.id)
            door = Door(server, port, adb_port)
        self._doors[phone.id] = door._replace(adb_port=adb_port)
        self._remote.changed()
        if not self.is_here(phone):
            self._remote.knocker.hurry(phone)
        return door.port

    async def _listen(self, number: str) -> tuple[asyncio.Server, int]:
        async def come(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
            ready = self._ready.get(number)
            if ready is None or ready.done():
                writer.close()                 # adb asks again; "connected" to nobody would be a lie
                return
            connection = writer.get_extra_info("socket")
            connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            ready.set_result((reader, writer))

        for port in protocol.TUNNEL_PORTS:
            try:
                server = await asyncio.start_server(
                    come, "127.0.0.1", port, limit=protocol.TUNNEL_LIMIT)
            except OSError as error:
                log.warning("port %d is taken: %s", port, error.errno)
                continue
            return server, int(server.sockets[0].getsockname()[1])
        raise OSError("no free port")

    def close(self, phone: Phone) -> None:
        door = self._doors.pop(phone.id, None)
        if door is None:
            return
        door.server.close()
        for task in tuple(self._serving.get(phone.id, ())):     # adb itself would hold on to one in use
            task.cancel()
        self._remote.changed()

    def backend_is_gone(self) -> None:
        self._is_off = True
        for phone in self._remote.store.all():
            self.close(phone)

    def stop(self) -> None:
        for door in self._doors.values():
            door.server.close()
        self._doors.clear()
        for serving in self._serving.values():
            for task in tuple(serving):
                task.cancel()

    async def serve(self, channel: Channel, phone: Phone) -> None:
        """One connection of the phone carries one of adb's, and ends with it."""
        if phone.id not in self._doors:
            channel.tell("refused", code="opendex_off" if self._is_off else "cut")
            channel.close()
            return
        task = asyncio.current_task()
        assert task is not None
        serving = self._serving.setdefault(phone.id, set())
        serving.add(task)
        try:
            await self._serve(channel, phone)
        except asyncio.CancelledError:
            if phone.id in self._doors:        # not `close`: the process is ending
                raise
        finally:
            serving.discard(task)

    async def _serve(self, channel: Channel, phone: Phone) -> None:
        channel.tell("ready")
        self._heard[phone.id] = time.monotonic()
        ready: asyncio.Future[Ends] = asyncio.get_running_loop().create_future()
        before = self._ready.get(phone.id)
        self._ready[phone.id] = ready
        if before is not None:
            before.cancel()                    # the phone has dialled anew, so the old one is dead
        self._remote.changed()
        # adbd never speaks first, so until adb comes only the end can be heard here, and the beats.
        ends = [asyncio.create_task(self._hear(channel, phone, ready)),
                asyncio.create_task(self._watch(phone))]
        try:
            waits: list[asyncio.Future[Any]] = [ready, *ends]
            await asyncio.wait(waits, return_when=asyncio.FIRST_COMPLETED)
            if ready.done() and not ready.cancelled():
                self._leave(phone, ready)
                await self._carry(channel, phone, ends, *ready.result())
        finally:
            for end in ends:
                end.cancel()
            await asyncio.gather(*ends, return_exceptions=True)
            self._leave(phone, ready)
            channel.close()
            self._remote.changed()

    def _leave(self, phone: Phone, ready: asyncio.Future[Ends]) -> None:
        if self._ready.get(phone.id) is ready:
            del self._ready[phone.id]

    async def _hear(self, channel: Channel, phone: Phone, ready: asyncio.Future[Ends]) -> None:
        while (frame := await channel.read()) is not None:
            self._heard[phone.id] = time.monotonic()
            if frame[0] == protocol.TUNNEL:
                writer = (await ready)[1]
                writer.write(frame[1])
                await writer.drain()

    async def _watch(self, phone: Phone) -> None:
        """An app that was ended says nothing, and QUIC takes half a minute to notice. The app beats on
        the connection that waits, and that speaks for the one in use as well."""
        limit = protocol.TUNNEL_LOST_MS / 1_000
        while (left := self._heard[phone.id] + limit - time.monotonic()) > 0:
            await asyncio.sleep(left)
        log.info("the app of %s has fallen silent", phone.model)

    async def _carry(
        self, channel: Channel, phone: Phone, ends: list[asyncio.Task[None]],
        reader: asyncio.StreamReader, writer: asyncio.StreamWriter,
    ) -> None:
        async def to_phone() -> None:
            while data := await reader.read(protocol.TUNNEL_LIMIT):
                await channel.push(protocol.encode(protocol.TUNNEL, data))

        self._in_use[phone.id] = self._in_use.get(phone.id, 0) + 1
        out = asyncio.create_task(to_phone())
        try:
            await asyncio.wait((out, *ends), return_when=asyncio.FIRST_COMPLETED)
        finally:
            out.cancel()
            await asyncio.gather(out, return_exceptions=True)
            writer.close()
            self._in_use[phone.id] -= 1
            if not self._in_use[phone.id]:
                del self._in_use[phone.id]
            log.info("adb's connection through the app of %s has ended", phone.model)
