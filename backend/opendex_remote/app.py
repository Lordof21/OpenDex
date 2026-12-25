"""Puts the parts of the remote control process together and keeps the list of connected phones."""
from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any

from . import __version__, protocol
from .line_tcp import Channel, TcpLine
from .pointer import InputThread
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
        self._line = TcpLine(self)
        self._sessions: dict[str, Session] = {}
        self._running: set[asyncio.Task[Any]] = set()

    async def start(self) -> None:
        """Raises OSError when no port is free."""
        await self._line.start()
        self.input.start()

    async def stop(self) -> None:
        """A button that a phone holds is released whatever happens; the rest has two seconds."""
        self._line.stop()
        for session in self._sessions.values():
            session.close("shutdown")
        if self._running:
            await asyncio.wait(self._running, timeout=STOP_S)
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
        try:
            await session.run()
        finally:
            self._running.discard(task)
            if self._sessions.get(phone.id) is session:
                del self._sessions[phone.id]

    # --- what the phones are told ---

    def about(self) -> dict[str, Any]:
        return {
            "limits": {
                "json": protocol.JSON_LIMIT, "image": protocol.IMAGE_LIMIT,
                "file": protocol.FILE_LIMIT,
            },
            "pc_name": self.store.name, "pc_version": __version__,
            "wol": {"mac": [], "broadcast": ""}, "endpoint": "", "addrs": [],
        }

    def state(self) -> dict[str, Any]:
        """The fields of `state` that are the same for every phone."""
        return {
            "lock": "open" if self.win.allowed() else "locked",
            "front": "normal", "opendex": "off", "own_window": False, "scroll_natural": True,
            "bundled": 0, "can_sleep": False, "wired": True,
        }
