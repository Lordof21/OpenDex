"""Wayland: the desktop asks the user once whether OpenDeX may move the pointer and see the screen,
and hands out a session for both (xdg-desktop-portal, RemoteDesktop with ScreenCast). Its key is kept,
so that the question does not come again."""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from app.storage.private_file import write_private

from ..protocol import Rect
from ..system import INPUT, SCREEN
from ..win_input import Contact, Monitor
from .bus import SESSION, Bus, BusError
from .keys import SYMS, sym_of

log = logging.getLogger(__name__)

PATH = Path.home() / ".opendex" / "remote" / "portal.json"
THINK_S = 300.0                                  # for the user to answer the desktop's question
WAY_PER_UNIT = 15 / 120                          # Wayland counts 15 for one notch of a wheel

_TO, _AT = "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop"
_REMOTE, _CAST = "org.freedesktop.portal.RemoteDesktop", "org.freedesktop.portal.ScreenCast"
_KEYBOARD_AND_POINTER, _MONITORS, _UNTIL_REVOKED, _NO_POINTER = 1 | 2, 1, 2, 1
_BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}      # BTN_… of the kernel


class Portal:
    def __init__(self, bus: Bus, path: Path = PATH) -> None:
        self._bus = bus
        self._path = path
        self._line: Any = None
        self._session = ""                       # empty while there is none
        self._is_asking = False
        self._streams: list[tuple[int, Rect]] = []
        self._answers: dict[str, asyncio.Future[tuple[int, dict[str, Any]]]] = {}
        self._listens = False

    @property
    def is_open(self) -> bool:
        return bool(self._session)

    def needs(self) -> tuple[str, ...]:
        return () if self.is_open else (INPUT, SCREEN)

    def monitors(self) -> list[Monitor]:
        return [Monitor(*rect, 1.0) for _, rect in self._streams]

    def stream(self, monitor: Rect) -> int:
        """PipeWire's number for its picture, 0 without one."""
        return next((node for node, rect in self._streams if rect == monitor), 0)

    def open(self) -> None:
        """From any thread. Whoever has said no is asked again when the next phone comes."""
        self._bus.spawn(self._open())

    async def _open(self) -> None:
        if self._is_asking or self.is_open:
            return
        self._is_asking = True
        try:
            await self._ask()
        except (BusError, TimeoutError, KeyError, IndexError, ValueError) as error:
            log.warning("the desktop gives no session: %s", error)
        finally:
            self._is_asking = False

    async def _ask(self) -> None:
        from dbus_fast import Variant

        if not self._listens:
            self._listens = True
            await self._bus.listen(SESSION, "org.freedesktop.portal.Request", "Response", self._answered)
            await self._bus.listen(SESSION, "org.freedesktop.portal.Session", "Closed", self._closed)
        self._line = await self._bus.line(SESSION)
        begun = await self._request(
            _REMOTE, "CreateSession", "a{sv}", {"session_handle_token": Variant("s", _token())})
        session = begun["session_handle"]
        devices = {"types": Variant("u", _KEYBOARD_AND_POINTER),
                   "persist_mode": Variant("u", _UNTIL_REVOKED)}
        key = self._key()
        if key:
            devices["restore_token"] = Variant("s", key)
        await self._request(_REMOTE, "SelectDevices", "oa{sv}", session, devices)
        await self._request(_CAST, "SelectSources", "oa{sv}", session, {
            "types": Variant("u", _MONITORS), "multiple": Variant("b", True),
            "cursor_mode": Variant("u", _NO_POINTER)})
        given = await self._request(_REMOTE, "Start", "osa{sv}", session, "", {}, within=THINK_S)
        self._streams = [(int(node), place(about)) for node, about in given.get("streams", ())]
        if given.get("restore_token"):
            await asyncio.to_thread(
                write_private, self._path, json.dumps({"key": given["restore_token"]}))
        self._session = session
        log.info("the desktop allows it, with %d screens", len(self._streams))

    async def _request(
        self, interface: str, member: str, signature: str, *body: Any, within: float = 10.0,
    ) -> dict[str, Any]:
        """The portal answers with a signal, whose place is known before the question is asked."""
        from dbus_fast import Variant

        token = _token()
        me = self._line.unique_name.lstrip(":").replace(".", "_")
        path = f"{_AT}/request/{me}/{token}"
        answer = self._answers[path] = asyncio.get_running_loop().create_future()
        options = {**body[-1], "handle_token": Variant("s", token)}
        try:
            await self._bus.call(SESSION, _TO, _AT, interface, member, signature, *body[:-1], options)
            async with asyncio.timeout(within):
                code, results = await answer
        finally:
            del self._answers[path]
        if code:
            raise BusError(f"{member}: refused ({code})")
        return results

    def _answered(self, said: list[Any]) -> None:
        answer = self._answers.get(said[0])
        if answer is not None and not answer.done():
            answer.set_result((said[1], said[2]))

    def _closed(self, said: list[Any]) -> None:
        if said[0] == self._session:
            self._session, self._streams = "", []

    def _key(self) -> str:
        try:
            return str(json.loads(self._path.read_text("utf-8"))["key"])
        except (OSError, ValueError, KeyError, TypeError):
            return ""

    def notify(self, member: str, signature: str, *values: Any) -> bool:
        """From any thread, in order."""
        if not self.is_open:
            return False
        self._bus.loop.call_soon_threadsafe(
            self._bus.tell, self._line, _TO, _AT, _REMOTE, f"Notify{member}", f"oa{{sv}}{signature}",
            self._session, {}, *values)
        return True


def _token() -> str:
    return "opendex" + secrets.token_hex(6)


def place(about: dict[str, Any]) -> Rect:
    """Where a screen is on the desktop. One alone need not say so."""
    left, top = about.get("position") or (0, 0)
    width, height = about["size"]
    return left, top, left + width, top + height


class PortalInput:
    """Wayland tells nobody where the pointer is. `Desk.looks_around` says so, and pointer.py then
    sends ways and no places."""

    def __init__(self, portal: Portal, is_locked: Callable[[], bool]) -> None:
        self._portal = portal
        self._is_locked = is_locked
        self.refused = 0

    def allowed(self) -> bool:
        return not self._is_locked()

    def cursor(self) -> tuple[int, int] | None:
        return None

    def monitors(self) -> list[Monitor]:
        return self._portal.monitors()

    def move_to(self, x: int, y: int) -> bool:
        return False

    def move_by(self, dx: int, dy: int) -> bool:
        return self._tell("PointerMotion", "dd", float(dx), float(dy))

    def button(self, name: str, down: bool, at: tuple[int, int] | None) -> bool:
        return self._tell("PointerButton", "iu", _BUTTONS[name], int(down), is_release=not down)

    def wheel(self, vertical: float, horizontal: float) -> bool:
        return self._tell(
            "PointerAxis", "dd", horizontal * WAY_PER_UNIT, -vertical * WAY_PER_UNIT)

    def touch(self, contacts: Sequence[Contact]) -> bool:
        return False

    def keys(self, events: Sequence[tuple[int, bool]]) -> bool:
        return all([self._key(SYMS[vk], down) for vk, down in events if vk in SYMS])

    def unicode(self, char: str) -> bool:
        sym = sym_of(char)
        return self._key(sym, True) and self._key(sym, False)

    def stroke(self, char: str) -> tuple[int, bool] | None:
        return None

    def composes(self) -> bool:
        return False

    def modifiers_held(self) -> bool:
        return False                             # Wayland does not say

    def lend_foreground(self) -> None:
        pass

    def release_owed(self) -> None:
        pass

    def raise_priority(self) -> None:
        pass

    def _key(self, sym: int, down: bool) -> bool:
        return self._tell("KeyboardKeysym", "iu", sym, int(down), is_release=not down)

    def _tell(self, member: str, signature: str, *values: Any, is_release: bool = False) -> bool:
        done = (is_release or self.allowed()) and self._portal.notify(member, signature, *values)
        self.refused += not done
        return done
