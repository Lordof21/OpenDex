"""Says to OpenDeX's shell, while that waits in the tray without a backend, whether a phone's app is here
(frontend/src-tauri/src/arrival.rs).

Two named events of Windows per phone, `here` and `away`, of which one is set. Whoever waits for them
costs nothing, finds out how things stand when it begins to wait, and needs no key: that a phone is
here is no secret among the programs of one user. Connecting is then the backend's business.
macOS and Linux have no such events; there the shell has a socket (posix.py, `shell_signs`).
"""
from __future__ import annotations

import asyncio
import ctypes
import logging
from collections.abc import Callable, Iterable
from typing import Any

log = logging.getLogger(__name__)

# The app has a line only while it is on the phone's screen. Whoever closes OpenDeX and goes on using the
# phone as a touchpad, with other apps in between, has not come anew.
AWAY_S = 600.0


def windows_signs() -> Callable[[str, bool], None]:
    kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateEventW.restype = ctypes.c_void_p
    kernel32.CreateEventW.argtypes = (ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_wchar_p)
    kernel32.SetEvent.argtypes = kernel32.ResetEvent.argtypes = (ctypes.c_void_p,)
    events: dict[str, Any] = {}                # kept: an event lives as long as somebody holds it

    def event(kind: str, android_id: str) -> Any:
        name = f"Local\\OpenDeX.{kind}.{android_id}"
        if name not in events:
            events[name] = kernel32.CreateEventW(None, True, False, name)
            if not events[name]:
                log.warning("no event for the shell: %s", ctypes.get_last_error())
        return events[name]

    def show(android_id: str, is_here: bool) -> None:
        on, off = event("here", android_id), event("away", android_id)
        if not is_here:
            on, off = off, on
        kernel32.ResetEvent(off)
        kernel32.SetEvent(on)

    return show


class Arrivals:
    """``show`` gets an ANDROID_ID and whether that phone's app is here."""

    def __init__(self, show: Callable[[str, bool], None]) -> None:
        self._show = show
        self._shown: dict[str, bool] = {}
        self._leaving: dict[str, asyncio.TimerHandle] = {}

    def look(self, phones: Iterable[tuple[str, bool]]) -> None:
        now = {android_id: is_here for android_id, is_here in phones if android_id}
        for android_id in self._shown.keys() - now.keys():      # unpaired
            self._stay(android_id)
            self._say(android_id, False)
            del self._shown[android_id]
        for android_id, is_here in now.items():
            if is_here:
                self._stay(android_id)
                self._say(android_id, True)
            elif not self._shown.get(android_id):
                self._say(android_id, False)
            elif android_id not in self._leaving:
                self._leaving[android_id] = asyncio.get_running_loop().call_later(AWAY_S, self._left, android_id)

    def stop(self) -> None:
        for android_id in tuple(self._leaving):
            self._stay(android_id)

    def _stay(self, android_id: str) -> None:
        timer = self._leaving.pop(android_id, None)
        if timer is not None:
            timer.cancel()

    def _left(self, android_id: str) -> None:
        self._leaving.pop(android_id, None)
        self._say(android_id, False)

    def _say(self, android_id: str, is_here: bool) -> None:
        if self._shown.get(android_id) is not is_here:
            self._shown[android_id] = is_here
            self._show(android_id, is_here)
