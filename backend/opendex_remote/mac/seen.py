"""The windows on the screen, from the front to the back, as the window server lists them. It costs a
millisecond, so whoever asks ten times a second gets the last answer for a while."""
from __future__ import annotations

import time
from typing import Any, NamedTuple

from ..programs import Program, look
from ..protocol import Rect

KEPT_S = 0.1
MOST_KNOWN = 200

_ON_SCREEN, _ONE, _NO_DESKTOP = 1, 8, 16         # kCGWindowListOption…


class Seen(NamedTuple):
    number: int
    pid: int
    owner: str                                   # the program, as the user knows it
    title: str                                   # empty without the permission for the screen
    layer: int                                   # 0 for usual windows, above it menus and the like
    rect: Rect
    is_open: bool                                # others may have its picture
    is_shown: bool                               # not minimized, and not on another space


_kept: tuple[float, list[Seen]] = (-KEPT_S, [])
_programs: dict[int, Program | None] = {}


def on_screen(is_fresh: bool = False) -> list[Seen]:
    global _kept
    if is_fresh or time.monotonic() - _kept[0] > KEPT_S:
        _kept = time.monotonic(), _asked(_ON_SCREEN | _NO_DESKTOP, 0)
    return _kept[1]


def one(number: int) -> Seen | None:
    """Also one that is not on the screen; None when it is gone."""
    return next((seen for seen in _asked(_ONE, number) if seen.number == number), None)


def _asked(options: int, number: int) -> list[Seen]:
    from Quartz import CGWindowListCopyWindowInfo

    return [read(about) for about in CGWindowListCopyWindowInfo(options, number) or ()]


def read(about: Any) -> Seen:
    bounds = about["kCGWindowBounds"]
    left, top = round(bounds["X"]), round(bounds["Y"])
    return Seen(
        int(about["kCGWindowNumber"]), int(about["kCGWindowOwnerPID"]),
        str(about.get("kCGWindowOwnerName") or ""), str(about.get("kCGWindowName") or ""),
        int(about.get("kCGWindowLayer", 0)),
        (left, top, left + round(bounds["Width"]), top + round(bounds["Height"])),
        int(about.get("kCGWindowSharingState", 1)) != 0,
        bool(about.get("kCGWindowIsOnscreen", False)))


def file_of(pid: int) -> str:
    """The name of the program's file, in lower case."""
    if pid not in _programs:
        if len(_programs) >= MOST_KNOWN:
            _programs.clear()
        _programs[pid] = look(pid)
    program = _programs[pid]
    return program.path.rpartition("/")[2].lower() if program else ""
