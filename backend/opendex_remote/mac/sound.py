"""How loud a Mac is, and what plays on it. macOS lets nobody change the level of a single program, and
since 15.4 tells only Apple's own programs what plays. Music and Spotify answer when they are asked."""
from __future__ import annotations

import asyncio
import ctypes
import struct
import time
from collections.abc import Callable, Iterable
from typing import NamedTuple

from .. import posix
from ..media import Player
from ..volumes import Session

ASK_S = 3.0                                      # each question starts a small program


def _code(name: str) -> int:
    return int(struct.unpack(">I", name.encode("ascii"))[0])


class _Address(ctypes.Structure):
    """AudioObjectPropertyAddress"""

    _fields_ = [("selector", ctypes.c_uint32), ("scope", ctypes.c_uint32), ("element", ctypes.c_uint32)]


_SYSTEM = 1
_DEFAULT = _Address(_code("dOut"), _code("glob"), 0)
_LEVEL, _MUTE = _Address(_code("vmvc"), _code("outp"), 0), _Address(_code("mute"), _code("outp"), 0)


class MacOutput:
    """The device that the Mac plays on at the moment, asked anew every time. A screen on HDMI may
    have no level of its own."""

    def __init__(self) -> None:
        self._audio = ctypes.CDLL("/System/Library/Frameworks/CoreAudio.framework/CoreAudio")

    def level(self) -> int | None:
        device = self._device()
        level = self._get(device, _LEVEL, ctypes.c_float()) if device else None
        if level is None:
            return None
        return 0 if self._get(device, _MUTE, ctypes.c_uint32()) else round(level * 100)

    def set(self, level: int) -> None:
        device = self._device()
        if device:
            self._set(device, _LEVEL, ctypes.c_float(level / 100))
            if level:
                self._set(device, _MUTE, ctypes.c_uint32(0))

    def sessions(self) -> Iterable[Session]:
        return ()

    def _device(self) -> int:
        return int(self._get(_SYSTEM, _DEFAULT, ctypes.c_uint32()) or 0)

    def _get(self, thing: int, what: _Address, value: ctypes.c_float | ctypes.c_uint32) -> float | None:
        size = ctypes.c_uint32(ctypes.sizeof(value))
        failed = self._audio.AudioObjectGetPropertyData(
            ctypes.c_uint32(thing), ctypes.byref(what), 0, None, ctypes.byref(size),
            ctypes.byref(value))
        return None if failed else value.value

    def _set(self, thing: int, what: _Address, value: ctypes.c_float | ctypes.c_uint32) -> None:
        self._audio.AudioObjectSetPropertyData(
            ctypes.c_uint32(thing), ctypes.byref(what), 0, None, ctypes.sizeof(value),
            ctypes.byref(value))


class _Known(NamedTuple):
    called: str
    length: str                                  # of the current track, in milliseconds


_PLAYERS = {
    "com.spotify.client": _Known("Spotify", "duration of current track"),
    "com.apple.Music": _Known("Music", "((duration of current track) * 1000) as integer"),
}


def _tell(app: str, *lines: str) -> str:
    inside = "\n".join(lines)
    return posix.run("/usr/bin/osascript", "-e", f'tell application id "{app}"\n{inside}\nend tell')


def _runs(app: str) -> bool:
    """Asking a program that is closed would start it."""
    from AppKit import NSRunningApplication

    return bool(NSRunningApplication.runningApplicationsWithBundleIdentifier_(app))


class MacPlayers:
    def __init__(self, tell: Callable[..., str] = _tell, runs: Callable[[str], bool] = _runs) -> None:
        self._tell = tell
        self._runs = runs
        self._read: list[Player] = []
        self._asked = -ASK_S

    async def read(self) -> list[Player]:
        """Between two questions `Player.now` goes on by itself."""
        if time.monotonic() - self._asked >= ASK_S:
            self._asked = time.monotonic()
            self._read = await asyncio.to_thread(self._look)
        return self._read

    def _look(self) -> list[Player]:
        found = []
        for app, known in _PLAYERS.items():
            if self._runs(app):
                said = self._tell(
                    app, 'if player state is stopped then return ""',
                    "return (player state as text) & linefeed & "
                    f"(((player position) * 1000) as integer) & linefeed & ({known.length})")
                player = read(app, known.called, said, int(time.time() * 1_000))
                if player is not None:
                    found.append(player)
        return found

    async def seek(self, app: str, to: int) -> bool:
        return await self._do(app, f"set player position to {to / 1_000:.3f}")

    async def toggle(self, app: str) -> bool:
        return await self._do(app, "playpause")

    async def skip(self, app: str, way: int) -> bool:
        return await self._do(app, "next track" if way > 0 else "previous track")

    async def _do(self, app: str, line: str) -> bool:
        if app not in _PLAYERS or not self._runs(app):
            return False
        said = await asyncio.to_thread(self._tell, app, line, 'return "ok"')
        self._asked = -ASK_S                     # the next look is a new one
        return said.strip() == "ok"


def read(app: str, called: str, said: str, now: int) -> Player | None:
    """From three lines: the state, the place and the length."""
    lines = said.split()
    if len(lines) != 3 or not all(line.lstrip("-").isdigit() for line in lines[1:]):
        return None
    length = int(lines[2])
    return Player(app, lines[0] == "playing", max(0, int(lines[1])), length if length > 0 else None,
                  now, length > 0, called, (True, True))
