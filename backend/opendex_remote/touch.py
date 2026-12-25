"""One phone's fingers on a live picture, as a touch screen of this PC.

Windows takes such a touch for real only as long as the frames make sense: every finger that is down
is in every frame, one that lifts does so where it was last, and a finger that rests is told again
before a tenth of a second is over. Otherwise it cancels all of them.
"""
from __future__ import annotations

import time
from collections.abc import Callable, Iterable

from .pointer import InputThread
from .protocol import Finger, Rect
from .win_input import FINGER_CANCELS, FINGER_LANDS, FINGER_LIFTS, FINGER_MOVES, Contact, WinInput

HOLD_S = 0.080
MOST_REFUSED = 3
WHOLE = 65_536


def on_screen(share: tuple[int, int], rect: Rect) -> tuple[int, int]:
    """The pixel under a finger. Never the outermost one: there a window is resized, not touched."""
    left, top, right, bottom = rect
    x = left + share[0] * (right - left) // WHOLE
    y = top + share[1] * (bottom - top) // WHOLE
    return min(max(x, left + 1), right - 2), min(max(y, top + 1), bottom - 2)


class Touchscreen:
    """Lives as long as the phone's connection; every method runs on the input thread."""

    def __init__(
        self, win: WinInput, thread: InputThread, clock: Callable[[], float] = time.perf_counter,
    ) -> None:
        self._win = win
        self._thread = thread
        self._clock = clock
        self._down: dict[int, tuple[int, int]] = {}    # where Windows has seen the fingers last
        self._sent = 0.0
        self._refused = 0                              # frames in a row

    def frame(self, fingers: Iterable[Finger], rect: Rect) -> None:
        """All fingers on the picture that has shown `rect` of the desktop."""
        contacts, left = [], dict(self._down)
        for number, phase, x, y in fingers:
            if phase == FINGER_CANCELS:
                self.cancel()
                return
            before = left.pop(number, None)
            if before is None and phase != FINGER_LANDS:
                continue                       # it has landed when nobody could take it
            if phase == FINGER_LIFTS and before is not None:
                contacts.append(Contact(number, FINGER_LIFTS, *before))
            else:
                step = FINGER_LANDS if before is None else FINGER_MOVES
                contacts.append(Contact(number, step, *on_screen((x, y), rect)))
        contacts += [Contact(number, FINGER_LIFTS, *place) for number, place in left.items()]
        self._send(contacts)

    def cancel(self) -> None:
        """The fingers are gone, the picture is another one, or nobody may touch the PC now."""
        if self._down:
            self._win.touch([
                Contact(number, FINGER_CANCELS, *place) for number, place in self._down.items()])
        self._down.clear()
        self._refused = 0

    def _send(self, contacts: list[Contact]) -> None:
        if not contacts:
            return
        self._sent = self._clock()
        down = {number: (x, y) for number, step, x, y in contacts if step != FINGER_LIFTS}
        if not self._win.touch(contacts):
            self._refused += 1
            if self._refused >= MOST_REFUSED or not down:    # no other frame would lift the last
                self.cancel()
            return
        self._refused = 0
        self._down = down
        if self._down:
            self._thread.beside = self._hold

    def _hold(self) -> bool:
        """While a finger rests, the phone has nothing to say."""
        if self._down and self._clock() - self._sent >= HOLD_S:
            self._send([
                Contact(number, FINGER_MOVES, *place) for number, place in self._down.items()])
        return bool(self._down)
