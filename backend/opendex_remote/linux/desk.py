"""What is on a Linux desktop at this moment, with the same methods as `Desk`."""
from __future__ import annotations

import time
from collections.abc import Callable

from .. import posix
from ..cursor import PointerNow
from ..desk import Caret
from ..programs import OPENDEX, look
from .x11 import X11

KEPT_S = 0.1
SCROLL_S = 30.0
MOST_KNOWN = 64


class LinuxDesk:
    """`x11` is None under Wayland, where a program knows of no window but its own."""

    def __init__(self, x11: X11 | None, clock: Callable[[], float] = time.monotonic) -> None:
        self._x = x11
        self._clock = clock
        self._files: dict[int, str] = {}         # by process
        self._over = (-KEPT_S, False)
        self._natural = (-SCROLL_S, True)

    def lock(self) -> str:
        return "locked"

    def front_is_higher(self) -> bool:
        return False

    def front(self) -> str:
        """The program of the window in front, in lower case."""
        if self._x is None:
            return ""
        number = self._x.number(self._x.root, "_NET_ACTIVE_WINDOW")
        return self.file_of(number) if number else ""

    def over_opendex(self) -> bool:
        if self._x is None:
            return False
        if self._clock() - self._over[0] > KEPT_S:
            number = self._x.under_cursor()
            self._over = self._clock(), bool(number) and self.file_of(number) == OPENDEX
        return self._over[1]

    def looks_around(self) -> bool:
        """Under Wayland always: only the way of the pointer can be told there."""
        return self._x is None

    def pointer(self) -> PointerNow | None:
        if self._x is None:
            return None
        arrow = 0
        return PointerNow(*self._x.cursor(), arrow, True)

    def scrolls_naturally(self) -> bool:
        """GNOME's setting for its touchpads; the way of the others is not written in one place."""
        if self._clock() - self._natural[0] > SCROLL_S:
            said = posix.run("gsettings", "get", "org.gnome.desktop.peripherals.touchpad",
                             "natural-scroll", within=0.5)
            self._natural = self._clock(), said.strip() != "false"
        return self._natural[1]

    async def caret(self, at: tuple[int, int] | None = None) -> Caret | None:
        """Only a desktop with accessibility switched on would say it."""
        return None

    def file_of(self, number: int) -> str:
        assert self._x is not None
        pid = self._x.number(self._x.window(number), "_NET_WM_PID")
        if pid not in self._files:
            if len(self._files) >= MOST_KNOWN:
                self._files.clear()
            program = look(pid) if pid else None
            self._files[pid] = program.path.rpartition("/")[2].lower() if program else ""
        return self._files[pid]
