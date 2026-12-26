"""The mouse and the keyboard under X11, by its own test extension, with the same methods as
`WinInput`."""
from __future__ import annotations

import time
from collections import OrderedDict
from collections.abc import Callable, Sequence

from ..win_input import Contact, Monitor
from .keys import SYMS, sym_of
from .x11 import X11

CLICK_UNITS = 60                         # X knows only whole clicks of a wheel, of 50 pixels or so
LEARNS_S = 0.012                         # programs read the keyboard anew after one of its keys changed
MOST_BORROWED = 40

_KEY, _KEY_UP, _BUTTON, _BUTTON_UP, _MOTION = 2, 3, 4, 5, 6
_BUTTONS = {"left": 1, "middle": 2, "right": 3}
_UP, _DOWN, _LEFT, _RIGHT = 4, 5, 6, 7
_HELD = 0x01 | 0x04 | 0x08 | 0x40        # Shift, Control, Alt, Super in the pointer's state


class X11Input:
    def __init__(
        self, x11: X11, is_locked: Callable[[], bool],
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._x = x11
        self._is_locked = is_locked
        self._sleep = sleep
        self.refused = 0
        self._rest = [0.0, 0.0]
        self._spare: list[int] | None = None              # keys that nothing is written on
        self._borrowed: OrderedDict[int, int] = OrderedDict()    # sym → such a key

    # --- looking ---

    def allowed(self) -> bool:
        return not self._is_locked()

    def cursor(self) -> tuple[int, int] | None:
        return self._x.cursor()

    def monitors(self) -> list[Monitor]:
        return self._x.monitors()

    def modifiers_held(self) -> bool:
        with self._x.lock:
            return bool(self._x.root.query_pointer().mask & _HELD)

    # --- the mouse ---

    def move_to(self, x: int, y: int) -> bool:
        return self._send((_MOTION, 0, x, y))

    def move_by(self, dx: int, dy: int) -> bool:
        return self._send((_MOTION, 1, dx, dy))

    def button(self, name: str, down: bool, at: tuple[int, int] | None) -> bool:
        click = (_BUTTON if down else _BUTTON_UP, _BUTTONS[name], 0, 0)
        moved = () if at is None else ((_MOTION, 0, *at),)
        return self._send(*moved, click, is_release=not down)

    def wheel(self, vertical: float, horizontal: float) -> bool:
        """120 units are one notch; up and right are positive. The rest waits for the next call."""
        events = []
        for axis, (units, more, less) in enumerate((
            (vertical, _UP, _DOWN), (horizontal, _RIGHT, _LEFT),
        )):
            self._rest[axis] += units
            clicks = int(self._rest[axis] / CLICK_UNITS)
            self._rest[axis] -= clicks * CLICK_UNITS
            for _ in range(abs(clicks)):
                button = more if clicks > 0 else less
                events += [(_BUTTON, button, 0, 0), (_BUTTON_UP, button, 0, 0)]
        return not events or self._send(*events)

    def touch(self, contacts: Sequence[Contact]) -> bool:
        return False

    # --- the keyboard ---

    def keys(self, events: Sequence[tuple[int, bool]]) -> bool:
        found = []
        for vk, down in events:
            sym = SYMS.get(vk)
            code = sym and (self._x.display.keysym_to_keycode(sym) or self._borrow(sym))
            if not code:
                return False
            found.append((_KEY if down else _KEY_UP, code, 0, 0))
        return self._send(*found, is_release=not any(down for _, down in events))

    def unicode(self, char: str) -> bool:
        """A key that is on no layout is given this character for a while. So it is the right one
        whatever layout is active, and whether or not Shift is held."""
        code = self._borrow(sym_of(char))
        return bool(code) and self._send((_KEY, code, 0, 0), (_KEY_UP, code, 0, 0))

    def stroke(self, char: str) -> tuple[int, bool] | None:
        return None                      # always `unicode`: X does not say which layout is active

    def composes(self) -> bool:
        return False

    def _borrow(self, sym: int) -> int:
        """0 when the keyboard has no key to spare."""
        if sym in self._borrowed:
            self._borrowed.move_to_end(sym)
            return self._borrowed[sym]
        with self._x.lock:
            display = self._x.display
            if self._spare is None:
                first = display.display.info.min_keycode
                keys = display.get_keyboard_mapping(first, display.display.info.max_keycode - first + 1)
                self._spare = [first + at for at, key in enumerate(keys) if not any(key)][-MOST_BORROWED:]
            if self._spare:
                code = self._spare.pop()
            elif self._borrowed:
                code = self._borrowed.popitem(last=False)[1]
            else:
                return 0
            display.change_keyboard_mapping(code, [(sym, sym)])
            display.sync()
            while display.pending_events():      # X tells us, too, that a key has changed
                display.next_event()
        self._borrowed[sym] = code
        self._sleep(LEARNS_S)
        return code

    # --- below ---

    def lend_foreground(self) -> None:
        """Nobody has to lend it here."""

    def release_owed(self) -> None:
        """A release is sent also behind the lock, so none is ever owed."""

    def raise_priority(self) -> None:
        """Only root may."""

    def _send(self, *events: tuple[int, int, int, int], is_release: bool = False) -> bool:
        from Xlib.ext import xtest

        if not is_release and not self.allowed():
            self.refused += 1
            return False
        with self._x.lock:
            for kind, detail, x, y in events:
                xtest.fake_input(self._x.display, kind, detail, x=x, y=y)
            self._x.display.flush()
        return True


