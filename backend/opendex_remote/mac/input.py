"""The mouse and the keyboard of a Mac, with the same methods as `WinInput`.

macOS leaves more to whoever makes an event than Windows does: a movement with a button down is a
drag, the second click of a double click has to say that it is one, and every key carries the
modifiers that are held.
"""
from __future__ import annotations

import ctypes
import math
import time
from collections.abc import Callable, Sequence
from typing import Any

from ..win_input import ALT, CTRL, SHIFT, WINDOWS, Contact, Monitor
from .keys import CODES, FLAGS, MEDIA_PLAY, MINUS, PLUS, extra_flags

PIXELS_PER_UNIT = 100 / 120             # a notch of 120 units is 100 pixels in a browser on Windows
ZOOM_UNITS = 120                        # for one Command and plus
AGAIN_S, AGAIN_PIXELS = 0.5, 5
_ALLOWED_FOR_S = 0.1

_HID, _SOURCE = 0, 1                    # kCGHIDEventTap, kCGEventSourceStateHIDSystemState
_MOVED = 5
# Down, up, dragged, and the button's number: kCGEvent… and kCGMouseButton…
_BUTTONS = {"left": (1, 2, 6, 0), "right": (3, 4, 7, 1), "middle": (25, 26, 27, 2)}
_CLICKS, _DELTA_X, _DELTA_Y = 1, 4, 5   # kCGMouseEvent…
_PIXELS = 0                             # kCGScrollEventUnitPixel
_MEDIA_DOWN, _MEDIA_UP, _PLAY = 0xA, 0xB, 16


class MacInput:
    def __init__(self, quartz: Any = None, clock: Callable[[], float] = time.monotonic) -> None:
        if quartz is None:
            import Quartz

            quartz = Quartz
        self._q = quartz
        self._clock = clock
        self.refused = 0
        self._source = quartz.CGEventSourceCreate(_SOURCE)
        self._buttons: list[str] = []            # that are down, in that order
        self._mods: set[int] = set()
        self._rest = [0.0, 0.0]
        self._zoom = 0.0
        self._last_click = ("", -AGAIN_S, 0, 0, 0)   # button, when, where, how many in a row
        self._allowed = (-1.0, False)

    # --- looking ---

    def allowed(self) -> bool:
        """False while the lock screen has the desktop."""
        now = self._clock()
        if now - self._allowed[0] > _ALLOWED_FOR_S:
            session = self._q.CGSessionCopyCurrentDictionary()
            # Without a session of its own another user is at the screen.
            is_ours = session is not None and bool(session.get("kCGSSessionOnConsoleKey", True))
            is_locked = bool(session and session.get("CGSSessionScreenIsLocked", False))
            self._allowed = now, is_ours and not is_locked
        return self._allowed[1]

    def cursor(self) -> tuple[int, int] | None:
        at = self._q.CGEventGetLocation(self._q.CGEventCreate(None))
        return math.floor(at.x), math.floor(at.y)

    def monitors(self) -> list[Monitor]:
        """In points, as everything on a Mac: one of them is as large to the eye on any screen."""
        found = []
        failed, displays, _count = self._q.CGGetActiveDisplayList(16, None, None)
        for display in () if failed else displays:
            bounds = self._q.CGDisplayBounds(display)
            left, top = round(bounds.origin.x), round(bounds.origin.y)
            found.append(Monitor(left, top, left + round(bounds.size.width),
                                 top + round(bounds.size.height), 1.0))
        return found

    # --- the mouse ---

    def move_to(self, x: int, y: int) -> bool:
        here = self.cursor() or (x, y)
        return self._move(x, y, x - here[0], y - here[1])

    def move_by(self, dx: int, dy: int) -> bool:
        """For whoever has caught the pointer: only the way counts there."""
        here = self.cursor() or (0, 0)
        return self._move(here[0] + dx, here[1] + dy, dx, dy)

    def _move(self, x: int, y: int, dx: int, dy: int) -> bool:
        held = self._buttons[-1] if self._buttons else None
        kind, button = (_BUTTONS[held][2], _BUTTONS[held][3]) if held else (_MOVED, 0)
        event = self._q.CGEventCreateMouseEvent(self._source, kind, (x, y), button)
        self._q.CGEventSetIntegerValueField(event, _DELTA_X, dx)
        self._q.CGEventSetIntegerValueField(event, _DELTA_Y, dy)
        return self._post(event)

    def button(self, name: str, down: bool, at: tuple[int, int] | None) -> bool:
        if at is not None and at != self.cursor():
            self.move_to(*at)
        x, y = at or self.cursor() or (0, 0)
        if down:
            self._last_click = name, self._clock(), x, y, self._count(name, x, y)
            self._buttons.append(name)
        elif name in self._buttons:
            self._buttons.remove(name)
        kind = _BUTTONS[name][0 if down else 1]
        event = self._q.CGEventCreateMouseEvent(self._source, kind, (x, y), _BUTTONS[name][3])
        self._q.CGEventSetIntegerValueField(event, _CLICKS, self._last_click[4])
        return self._post(event, is_release=not down)

    def _count(self, name: str, x: int, y: int) -> int:
        before, at, old_x, old_y, count = self._last_click
        is_again = (name == before and self._clock() - at <= AGAIN_S
                    and max(abs(x - old_x), abs(y - old_y)) <= AGAIN_PIXELS)
        return count + 1 if is_again else 1

    def wheel(self, vertical: float, horizontal: float) -> bool:
        """120 units are one notch; up and right are positive. A zoom comes as a wheel with Ctrl
        (pointer.py), which on a Mac would enlarge the whole screen."""
        if CTRL in self._mods:
            return self._enlarge(vertical)
        ways = []
        for axis, units in enumerate((vertical, -horizontal)):       # here left is positive
            whole = int(self._rest[axis] + units * PIXELS_PER_UNIT)
            self._rest[axis] += units * PIXELS_PER_UNIT - whole
            ways.append(whole)
        if not any(ways):
            return True
        return self._post(self._q.CGEventCreateScrollWheelEvent(self._source, _PIXELS, 2, *ways))

    def _enlarge(self, units: float) -> bool:
        self._zoom += units
        done = True
        while abs(self._zoom) >= ZOOM_UNITS:
            code = PLUS if self._zoom > 0 else MINUS
            self._zoom -= math.copysign(ZOOM_UNITS, self._zoom)
            for down in (True, False):
                event = self._q.CGEventCreateKeyboardEvent(self._source, code, down)
                self._q.CGEventSetFlags(event, FLAGS[WINDOWS])
                done = self._post(event) and done
        return done

    def touch(self, contacts: Sequence[Contact]) -> bool:
        return False                             # no program may be a touch screen here

    # --- the keyboard ---

    def keys(self, events: Sequence[tuple[int, bool]]) -> bool:
        done = True
        for vk, down in events:
            done = self._key(vk, down) and done
        return done

    def _key(self, vk: int, down: bool) -> bool:
        if vk == MEDIA_PLAY:
            return self._media(down)
        code = CODES.get(vk)
        if code is None:
            return False
        if vk in FLAGS:
            (self._mods.add if down else self._mods.discard)(vk)
            if vk == CTRL:
                self._zoom = 0.0
        event = self._q.CGEventCreateKeyboardEvent(self._source, code, down)
        flags = extra_flags(vk)
        for held in self._mods:
            flags |= FLAGS[held]
        self._q.CGEventSetFlags(event, flags)
        if WINDOWS in self._mods and chr(vk).isalnum() and vk < 0x5B:
            # The code is a place on the keyboard; a French one has another letter there.
            self._q.CGEventKeyboardSetUnicodeString(event, 1, chr(vk).lower())
        return self._post(event, is_release=not down)

    def _media(self, down: bool) -> bool:
        from AppKit import NSEvent

        system_defined, subtype = 14, 8
        make = NSEvent.otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2_  # noqa: E501
        state = _MEDIA_DOWN if down else _MEDIA_UP
        event = make(system_defined, (0, 0), state << 8, 0, 0, None, subtype,
                     _PLAY << 16 | state << 8, -1)
        return self._post(event.CGEvent(), is_release=not down)

    def unicode(self, char: str) -> bool:
        """The character itself: every program of a Mac takes it, whatever the keyboard's layout."""
        length = len(char.encode("utf-16-le", "surrogatepass")) // 2
        done = True
        for down in (True, False):
            event = self._q.CGEventCreateKeyboardEvent(self._source, 0, down)
            self._q.CGEventSetFlags(event, 0)
            self._q.CGEventKeyboardSetUnicodeString(event, length, char)
            done = self._post(event) and done
        return done

    def stroke(self, char: str) -> tuple[int, bool] | None:
        return None                              # always `unicode`

    def composes(self) -> bool:
        return False

    def modifiers_held(self) -> bool:
        flags = self._q.CGEventSourceFlagsState(_SOURCE)
        return bool(flags & (FLAGS[SHIFT] | FLAGS[CTRL] | FLAGS[ALT] | FLAGS[WINDOWS]))

    # --- below ---

    def lend_foreground(self) -> None:
        """Nobody has to lend it here."""

    def release_owed(self) -> None:
        """A release is sent also behind the lock, so none is ever owed."""

    def raise_priority(self) -> None:
        interactive = 0x21                       # QOS_CLASS_USER_INTERACTIVE
        ctypes.CDLL(None).pthread_set_qos_class_self_np(interactive, 0)

    def _post(self, event: Any, is_release: bool = False) -> bool:
        if not is_release and not self.allowed():
            self.refused += 1
            return False
        self._q.CGEventPost(_HID, event)
        return True
