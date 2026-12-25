"""Puts the parts of the remote control process together and keeps the list of connected phones."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from . import __version__, protocol
from .announce import Neighbourhood
from .line_iroh import IrohLine
from .line_tcp import Channel, TcpLine
from .pointer import InputThread
from .qr import QrPairing
from .session import Session

if TYPE_CHECKING:
    from .store import Phone, Store
    from .win_input import WinInput

log = logging.getLogger(__name__)

MOST_PHONES = 2
STOP_S = 2


class Remote:
    def __init__(self, store: Store, win: WinInput) -> None:
        self.store = store
        self.win = win
        self.input = InputThread(win)
        self._cable = TcpLine(self)
        self._wireless = IrohLine(self)
        self._nearby = Neighbourhood(self._network_changed)
        self.qr = QrPairing(self)
        self._sessions: dict[str, Session] = {}
        self._running: set[asyncio.Task[Any]] = set()
        self.watchers: set[Callable[[], None]] = set()
        self.unused = asyncio.Event()   # the last phone was unpaired, so there is nothing to do

    async def start(self) -> None:
        """Raises OSError when no port is free."""
        await self._cable.start()
        self.input.start()
        await self._nearby.start()
        if self.store.all():
            await self.open_wireless()

    async def open_wireless(self) -> None:
        """From the first pairing on: who does not use a phone gets no open port."""
        if await self._wireless.start():
            await self._nearby.announce(self._wireless.id, self._wireless.port)

    def _network_changed(self) -> None:
        task = asyncio.ensure_future(self._wireless.network_changed())
        self._running.add(task)
        task.add_done_callback(self._running.discard)

    async def stop(self) -> None:
        """A button that a phone holds is released whatever happens; the rest has two seconds."""
        self._cable.stop()
        for session in self._sessions.values():
            session.close("shutdown")
        if self._running:
            await asyncio.wait(self._running, timeout=STOP_S)
        await self._cable.drop()
        await self._nearby.stop()
        await self._wireless.stop()
        self.input.stop()

    # --- connections ---

    def is_full(self, phone: Phone) -> bool:
        others = self._sessions.keys() - {phone.id}
        return len(others) >= MOST_PHONES

    async def serve(self, channel: Channel, phone: Phone, hello: dict[str, Any]) -> None:
        """A phone that comes twice has lost its first connection before we noticed."""
        before = self._sessions.get(phone.id)
        if before is not None:
            before.close("replaced")
        session = self._sessions[phone.id] = Session(self, channel, phone, hello)
        task = asyncio.current_task()
        assert task is not None
        self._running.add(task)
        log.info("phone %s: connected", phone.model)
        self.changed()
        try:
            await session.run()
        finally:
            self._running.discard(task)
            if self._sessions.get(phone.id) is session:
                del self._sessions[phone.id]
                self.changed()

    # --- what OpenDeX's backend may do ---

    def changed(self) -> None:
        """Something in `status` may be different now."""
        for watcher in tuple(self.watchers):
            watcher()

    def status(self) -> dict[str, Any]:
        """No key in here."""
        phones = []
        for phone in self.store.all():
            session = self._sessions.get(phone.id)
            phones.append({
                "phone": phone.id, "android_id": phone.android_id, "name": phone.name,
                "model": phone.model, "control": phone.control, "connected": session is not None,
                "line": session.line if session else None, "app": session.app if session else None,
                "proto": session.proto if session else None,
                "moved": session is not None and session.has_moved,
            })
        return {
            "pc": self.store.pc, "version": __version__, "proto": protocol.PROTO,
            "proto_min": protocol.PROTO_MIN, "phones": phones, "pairing": self.qr.asked(),
        }

    async def pair(self, phone: Phone) -> None:
        await self.store.add(phone)
        for old in self._sessions.keys() - {kept.id for kept in self.store.all()}:
            self._sessions[old].close("cut")   # the same phone, with an app that is gone
        self.unused.clear()
        self.changed()

    async def unpair(self, phone: Phone) -> None:
        await self.store.remove(phone.id)
        self.cut(phone, "cut")
        self.changed()
        self.rest()

    def rest(self) -> None:
        """Without a phone, and without one that is being paired, there is nothing left to do."""
        if not self.store.all() and not self.qr.is_open and self.qr.asked() is None:
            self.unused.set()

    async def set_control(self, phone: Phone, on: bool) -> None:
        await self.store.set_control(phone, on)
        self.changed()

    def cut(self, phone: Phone, reason: str) -> None:
        session = self._sessions.get(phone.id)
        if session is not None:
            session.close(reason)

    # --- what the phones are told ---

    def introduction(self, key: bytes) -> dict[str, Any]:
        """What a phone stores when it is paired. The only text that ever holds a key."""
        about = self.about()
        return {
            "pc": self.store.pc, "name": about["pc_name"], "link_key": key.hex(),
            "endpoint": about["endpoint"], "addrs": about["addrs"], **about["wol"],
        }

    def about(self) -> dict[str, Any]:
        network, port = self._nearby.network, self._wireless.port
        return {
            "limits": {
                "json": protocol.JSON_LIMIT, "image": protocol.IMAGE_LIMIT,
                "file": protocol.FILE_LIMIT,
            },
            "pc_name": self.store.name, "pc_version": __version__,
            "wol": {"mac": network.macs, "broadcast": network.broadcast},
            "endpoint": self._wireless.id if port else "",
            "addrs": [f"{address}:{port}" for address in network.addresses] if port else [],
        }

    def state(self) -> dict[str, Any]:
        """The fields of `state` that are the same for every phone."""
        return {
            "lock": "open" if self.win.allowed() else "locked",
            "front": "normal", "opendex": "off", "own_window": False, "scroll_natural": True,
            "bundled": 0, "can_sleep": False, "wired": self._nearby.network.wired,
        }
