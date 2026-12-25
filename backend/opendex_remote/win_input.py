"""The mouse and the keyboard of this PC: one thin layer over `SendInput`.

Only the thread `input` may call it (pointer.py), `allowed` excepted. Nothing here raises: a call
that Windows turned away returns False and is counted. The module can be imported anywhere, but a
`WinInput` exists only on Windows.
"""
from __future__ import annotations

import ctypes
import time
from collections.abc import Sequence
from ctypes import wintypes
from typing import Any, NamedTuple

# On every event we make: code that watches the mouse can tell our hand from the user's.
MARK = 0x4F44_5058

CTRL = 0x11

_ALLOWED_FOR_S = 0.1

_MOUSE, _KEYBOARD = 0, 1
_MOVE, _WHEEL, _HWHEEL = 0x0001, 0x0800, 0x1000
_ABSOLUTE = 0x8000 | 0x4000 | _MOVE   # over the whole virtual desktop, not only the main monitor
_BUTTONS = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}
_SWAPPED = {"left": "right", "right": "left"}
_KEY_EXTENDED, _KEY_UP, _KEY_SCANCODE = 0x0001, 0x0002, 0x0008
# Page, end, home, arrows, insert, delete, Windows: without the flag they are the number pad's.
_EXTENDED = frozenset((*range(0x21, 0x29), 0x2D, 0x2E, 0x5B))
_PRINT_SCREEN = 0x2C                  # its scan code means Alt+PrintScreen


class Monitor(NamedTuple):
    left: int
    top: int
    right: int
    bottom: int
    scale: float


class _MouseInput(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG), ("dy", wintypes.LONG), ("data", wintypes.DWORD),
        ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t),
    ]


class _KeyInput(ctypes.Structure):
    _fields_ = [
        ("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD),
        ("time", wintypes.DWORD), ("extra", ctypes.c_size_t),
    ]


class _Either(ctypes.Union):
    _fields_ = [("mouse", _MouseInput), ("key", _KeyInput)]


class _Input(ctypes.Structure):
    _anonymous_ = ("either",)
    _fields_ = [("type", wintypes.DWORD), ("either", _Either)]


class WinInput:
    def __init__(self) -> None:
        self.refused = 0
        self._rest = [0.0, 0.0]                      # wheel units below one, vertical, horizontal
        self._down: dict[str, tuple[int, int]] = {}  # the flags a held button went down with
        self._owed: list[_Input] = []                # releases that Windows has not taken yet
        self._allowed = (-1.0, False)
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._shcore: Any = ctypes.WinDLL("shcore", use_last_error=True)
        self._kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
        self._monitor_proc: Any = ctypes.WINFUNCTYPE(
            wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT),
            wintypes.LPARAM,
        )
        self._declare()

    def _declare(self) -> None:
        user32, kernel32 = self._user32, self._kernel32
        uint = ctypes.POINTER(wintypes.UINT)
        for function, result, arguments in (
            (user32.SendInput, wintypes.UINT,
             (wintypes.UINT, ctypes.POINTER(_Input), ctypes.c_int)),
            (user32.GetCursorPos, wintypes.BOOL, (ctypes.POINTER(wintypes.POINT),)),
            (user32.GetSystemMetrics, ctypes.c_int, (ctypes.c_int,)),
            (user32.MapVirtualKeyW, wintypes.UINT, (wintypes.UINT, wintypes.UINT)),
            (user32.EnumDisplayMonitors, wintypes.BOOL,
             (wintypes.HDC, ctypes.POINTER(wintypes.RECT), self._monitor_proc, wintypes.LPARAM)),
            (user32.OpenInputDesktop, wintypes.HANDLE,
             (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)),
            (user32.CloseDesktop, wintypes.BOOL, (wintypes.HANDLE,)),
            (self._shcore.GetDpiForMonitor, ctypes.c_long,
             (wintypes.HMONITOR, ctypes.c_int, uint, uint)),
            (kernel32.GetCurrentThread, wintypes.HANDLE, ()),
            (kernel32.SetThreadPriority, wintypes.BOOL, (wintypes.HANDLE, ctypes.c_int)),
        ):
            function.restype, function.argtypes = result, arguments

    # --- looking ---

    def allowed(self) -> bool:
        """False while the lock screen or a User Account Control window has the desktop."""
        now = time.monotonic()
        asked, answer = self._allowed
        if now - asked > _ALLOWED_FOR_S:
            read_objects = 0x0001
            desktop = self._user32.OpenInputDesktop(0, False, read_objects)
            answer = bool(desktop)
            if desktop:
                self._user32.CloseDesktop(desktop)
            self._allowed = (now, answer)
        return answer

    def cursor(self) -> tuple[int, int] | None:
        point = wintypes.POINT()
        if not self._user32.GetCursorPos(ctypes.byref(point)):
            return None
        return point.x, point.y

    def monitors(self) -> list[Monitor]:
        found: list[Monitor] = []

        def visit(monitor: Any, _dc: Any, rect: Any, _data: Any) -> bool:
            x, y = wintypes.UINT(96), wintypes.UINT(96)
            self._shcore.GetDpiForMonitor(monitor, 0, ctypes.byref(x), ctypes.byref(y))
            r = rect.contents
            found.append(Monitor(r.left, r.top, r.right, r.bottom, x.value / 96))
            return True

        self._user32.EnumDisplayMonitors(None, None, self._monitor_proc(visit), 0)
        return found

    # --- the mouse ---

    def move_to(self, x: int, y: int) -> bool:
        return self._send(self._place(x, y))

    def move_by(self, dx: int, dy: int) -> bool:
        return self._send(_mouse(_MOVE, dx, dy))

    def button(self, name: str, down: bool, at: tuple[int, int] | None) -> bool:
        """`at` moves the pointer first, in the same call but as an event of its own: some programs
        take a click that moves as well for one at the old place."""
        if down:
            swapped = self._metric(23)   # SM_SWAPBUTTON: Windows swaps what we send once more
            self._down[name] = _BUTTONS[_SWAPPED.get(name, name) if swapped else name]
            click = _mouse(self._down[name][0])
        else:
            click = _mouse(self._down.pop(name, _BUTTONS[name])[1])
        return self._send(click) if at is None else self._send(self._place(*at), click)

    def wheel(self, vertical: float, horizontal: float) -> bool:
        """120 units are one notch; up and right are positive. Fractions wait for the next call."""
        events = []
        for axis, (flags, units) in enumerate(((_WHEEL, vertical), (_HWHEEL, horizontal))):
            whole = int(self._rest[axis] + units)
            self._rest[axis] += units - whole
            if whole:
                events.append(_mouse(flags, data=whole))
        return not events or self._send(*events)

    # --- the keyboard ---

    def keys(self, events: Sequence[tuple[int, bool]]) -> bool:
        """Virtual keys going down (True) or up, in this order and with nothing in between."""
        return self._send(*(self._key(vk, down) for vk, down in events))

    def _key(self, vk: int, down: bool) -> _Input:
        scan = 0 if vk == _PRINT_SCREEN else self._user32.MapVirtualKeyW(vk, 4)   # to scan code, EX
        flags = 0 if down else _KEY_UP
        if vk in _EXTENDED or scan >> 8:
            flags |= _KEY_EXTENDED
        if scan:   # games and remote desktops read only this
            flags |= _KEY_SCANCODE
        return _Input(_KEYBOARD, _Either(key=_KeyInput(vk, scan & 0xFF, flags, 0, MARK)))

    # --- below ---

    def release_owed(self) -> None:
        """Sends the releases that the lock screen or a window of higher rights has kept off. Any
        other call does so too."""
        if self._owed:
            self._send()

    def raise_priority(self) -> None:
        """For the calling thread: a busy PC still has a pointer that follows the finger."""
        highest = 2
        self._kernel32.SetThreadPriority(self._kernel32.GetCurrentThread(), highest)

    def _metric(self, index: int) -> int:
        return int(self._user32.GetSystemMetrics(index))

    def _place(self, x: int, y: int) -> _Input:
        left, top, width, height = (self._metric(index) for index in (76, 77, 78, 79))
        return _mouse(
            _ABSOLUTE,
            # The middle of the pixel: its edge rounds to the neighbour on some widths.
            int((x - left + 0.5) * 65_536 / width),
            int((y - top + 0.5) * 65_536 / height),
        )

    def _send(self, *events: _Input) -> bool:
        due = (*self._owed, *events)
        if self.allowed():
            array = (_Input * len(due))(*due)
            if self._user32.SendInput(len(due), array, ctypes.sizeof(_Input)) == len(due):
                self._owed.clear()
                return True
        self.refused += 1
        self._owed = [event for event in due if _releases(event)]
        return False


def _releases(event: _Input) -> bool:
    if event.type == _KEYBOARD:
        return bool(event.key.flags & _KEY_UP)
    return any(event.mouse.flags == up for _, up in _BUTTONS.values())


def _mouse(flags: int, dx: int = 0, dy: int = 0, data: int = 0) -> _Input:
    fields = _MouseInput(dx, dy, data & 0xFFFF_FFFF, flags, 0, MARK)
    return _Input(_MOUSE, _Either(mouse=fields))
