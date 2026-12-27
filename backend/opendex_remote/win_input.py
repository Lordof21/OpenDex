"""The mouse, the keyboard and a touch screen of this PC: one thin layer over `SendInput` and
`InjectTouchInput`.

Only the thread `input` may send with it (pointer.py); questions may come from anywhere. Nothing
here raises: a call that Windows turned away returns False and is counted. The module can be
imported anywhere, but a `WinInput` exists only on Windows.
"""
from __future__ import annotations

import ctypes
import time
from collections.abc import Sequence
from ctypes import wintypes
from typing import Any, NamedTuple

# On every event we make: code that watches the mouse can tell our hand from the user's.
MARK = 0x4F44_5058

SHIFT, CTRL, ALT, WINDOWS = 0x10, 0x11, 0x12, 0x5B
# What a finger does in one frame, by the numbers of docs/PHONE_APP_PROTOCOL.md.
FINGER_LANDS, FINGER_MOVES, FINGER_LIFTS, FINGER_CANCELS = range(4)

_ALLOWED_FOR_S = 0.1

_MOUSE, _KEYBOARD = 0, 1
_MOVE, _WHEEL, _HWHEEL = 0x0001, 0x0800, 0x1000
_ABSOLUTE = 0x8000 | 0x4000 | _MOVE   # over the whole virtual desktop, not only the main monitor
_BUTTONS = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}
_SWAPPED = {"left": "right", "right": "left"}
_KEY_EXTENDED, _KEY_UP, _KEY_UNICODE, _KEY_SCANCODE = 0x0001, 0x0002, 0x0004, 0x0008
# Page, end, home, arrows, insert, delete, Windows: without the flag they are the number pad's.
_EXTENDED = frozenset((*range(0x21, 0x29), 0x2D, 0x2E, WINDOWS))
_PRINT_SCREEN = 0x2C                  # its scan code means Alt+PrintScreen
_CAPS_LOCK, _RIGHT_WINDOWS = 0x14, 0x5C
_COMPOSED = frozenset((0x04, 0x11, 0x12))   # Chinese, Japanese and Korean go through a method
_MOST_FINGERS, _NO_RINGS = 10, 3      # the user sees the own finger, not Windows' picture of it
_TOUCH, _NOT_READY, _BREATH_S = 2, 21, 0.001
_IN_RANGE, _IN_CONTACT, _CANCELED = 0x0002, 0x0004, 0x8000
_LANDS, _MOVES, _LIFTS = 0x0001_0000, 0x0002_0000, 0x0004_0000
_STEPS = {
    FINGER_LANDS: _LANDS | _IN_RANGE | _IN_CONTACT, FINGER_MOVES: _MOVES | _IN_RANGE | _IN_CONTACT,
    FINGER_LIFTS: _LIFTS, FINGER_CANCELS: _LIFTS | _CANCELED,
}
_IME_CONTROL, _GET_OPEN, _ABORT_IF_HUNG, _IME_PATIENCE_MS = 0x0283, 0x0005, 0x0002, 50


class Monitor(NamedTuple):
    left: int
    top: int
    right: int
    bottom: int
    scale: float


class Contact(NamedTuple):
    """A finger on the desktop. `step` is one of `FINGER_…`."""

    number: int
    step: int
    x: int
    y: int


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


class _PointerInfo(ctypes.Structure):
    _fields_ = [
        ("kind", wintypes.DWORD), ("number", wintypes.UINT), ("frame", wintypes.UINT),
        ("flags", wintypes.DWORD), ("device", wintypes.HANDLE), ("window", wintypes.HWND),
        ("place", wintypes.POINT), ("himetric", wintypes.POINT),
        ("raw_place", wintypes.POINT), ("raw_himetric", wintypes.POINT),
        ("time", wintypes.DWORD), ("history", wintypes.UINT), ("data", ctypes.c_int32),
        ("keys", wintypes.DWORD), ("counter", ctypes.c_uint64), ("change", ctypes.c_int),
    ]


class _TouchInfo(ctypes.Structure):
    _fields_ = [
        ("pointer", _PointerInfo), ("flags", wintypes.DWORD), ("mask", wintypes.DWORD),
        ("area", wintypes.RECT), ("raw_area", wintypes.RECT), ("orientation", wintypes.UINT),
        ("pressure", wintypes.UINT),
    ]


class WinInput:
    def __init__(self) -> None:
        self.refused = 0
        self._rest = [0.0, 0.0]                      # wheel units below one, vertical, horizontal
        self._down: dict[str, tuple[int, int]] = {}  # the flags a held button went down with
        self._owed: list[_Input] = []                # releases that Windows has not taken yet
        self._allowed = (-1.0, False)
        self._has_screen: bool | None = None         # a touch screen; None until the first finger
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._shcore: Any = ctypes.WinDLL("shcore", use_last_error=True)
        self._kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
        self._imm32: Any = ctypes.WinDLL("imm32", use_last_error=True)
        self._monitor_proc: Any = ctypes.WINFUNCTYPE(
            wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT),
            wintypes.LPARAM,
        )
        self._declare()

    def _declare(self) -> None:
        user32, kernel32 = self._user32, self._kernel32
        uint = ctypes.POINTER(wintypes.UINT)
        window, layout = wintypes.HWND, wintypes.HKL
        for function, result, arguments in (
            (user32.SendInput, wintypes.UINT,
             (wintypes.UINT, ctypes.POINTER(_Input), ctypes.c_int)),
            (user32.InitializeTouchInjection, wintypes.BOOL, (wintypes.UINT, wintypes.DWORD)),
            (user32.InjectTouchInput, wintypes.BOOL,
             (wintypes.UINT, ctypes.POINTER(_TouchInfo))),
            (user32.GetCursorPos, wintypes.BOOL, (ctypes.POINTER(wintypes.POINT),)),
            (user32.GetSystemMetrics, ctypes.c_int, (ctypes.c_int,)),
            (user32.GetForegroundWindow, window, ()),
            (user32.GetWindowThreadProcessId, wintypes.DWORD, (window, ctypes.c_void_p)),
            (user32.GetKeyboardLayout, layout, (wintypes.DWORD,)),
            (user32.AllowSetForegroundWindow, wintypes.BOOL, (wintypes.DWORD,)),
            (user32.GetAsyncKeyState, ctypes.c_short, (ctypes.c_int,)),
            (user32.GetKeyState, ctypes.c_short, (ctypes.c_int,)),
            (user32.VkKeyScanExW, ctypes.c_short, (wintypes.WCHAR, layout)),
            (user32.MapVirtualKeyExW, wintypes.UINT, (wintypes.UINT, wintypes.UINT, layout)),
            (user32.ToUnicodeEx, ctypes.c_int,
             (wintypes.UINT, wintypes.UINT, ctypes.c_void_p, wintypes.LPWSTR, ctypes.c_int,
              wintypes.UINT, layout)),
            (user32.SendMessageTimeoutW, ctypes.c_ssize_t,
             (window, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM, wintypes.UINT,
              wintypes.UINT, ctypes.POINTER(ctypes.c_size_t))),
            (self._imm32.ImmGetDefaultIMEWnd, window, (window,)),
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

    # --- the touch screen ---

    def touch(self, contacts: Sequence[Contact]) -> bool:
        """One frame, with every finger that is on the screen. Windows moves the pointer out of
        sight, and back with the next movement of a mouse."""
        if not self.allowed():
            self.refused += 1
            return False
        if self._has_screen is None:
            self._has_screen = bool(
                self._user32.InitializeTouchInjection(_MOST_FINGERS, _NO_RINGS))
        frame = (_TouchInfo * len(contacts))(*(_finger(contact) for contact in contacts))
        for _ in range(2 if self._has_screen else 0):
            if self._user32.InjectTouchInput(len(frame), frame):
                return True
            if ctypes.get_last_error() != _NOT_READY:   # two frames were too close together
                break
            time.sleep(_BREATH_S)
        self.refused += 1
        return False

    # --- the keyboard ---

    def keys(self, events: Sequence[tuple[int, bool]]) -> bool:
        """Virtual keys going down (True) or up, in this order and with nothing in between."""
        layout = self._layout()
        return self._send(*(self._key(vk, down, layout) for vk, down in events))

    def unicode(self, char: str) -> bool:
        """The character itself, without a key. Works in every layout, but not in every program."""
        units = memoryview(char.encode("utf-16-le", "surrogatepass")).cast("H")
        return self._send(*(
            _Input(_KEYBOARD, _Either(key=_KeyInput(0, unit, _KEY_UNICODE | up, 0, MARK)))
            for unit in units for up in (0, _KEY_UP)
        ))

    def stroke(self, char: str) -> tuple[int, bool] | None:
        """The key that types this character in the window in front, and whether with Shift. None
        when it takes more than that: AltGr, a dead key, Caps Lock, or a key that is not there."""
        if ord(char) > 0xFFFF:
            return None
        layout = self._layout()
        found = self._user32.VkKeyScanExW(char, layout) & 0xFFFF
        vk, shift = found & 0xFF, found >> 8
        if shift > 1:
            return None
        # The question the other way round finds out about dead keys and Caps Lock.
        state, said = (ctypes.c_ubyte * 256)(), ctypes.create_unicode_buffer(8)
        state[SHIFT] = 0x80 * shift
        state[_CAPS_LOCK] = self._user32.GetKeyState(_CAPS_LOCK) & 1
        only_asking = 0x4
        count = self._user32.ToUnicodeEx(
            vk, self._user32.MapVirtualKeyExW(vk, 0, layout), state, said, len(said), only_asking,
            layout,
        )
        return (vk, bool(shift)) if count == 1 and said.value == char else None

    def composes(self) -> bool:
        """Whether an input method waits for keys in front, to make other characters of them."""
        if self._layout() & 0xFF not in _COMPOSED:
            return False
        method = self._imm32.ImmGetDefaultIMEWnd(self._user32.GetForegroundWindow())
        is_open = ctypes.c_size_t()
        return bool(method and self._user32.SendMessageTimeoutW(
            method, _IME_CONTROL, _GET_OPEN, 0, _ABORT_IF_HUNG, _IME_PATIENCE_MS,
            ctypes.byref(is_open),
        ) and is_open.value)

    def modifiers_held(self) -> bool:
        """Somebody at the PC, or a gesture, has one down: what we typed would become a shortcut."""
        return any(
            self._user32.GetAsyncKeyState(vk) < 0
            for vk in (SHIFT, CTRL, ALT, WINDOWS, _RIGHT_WINDOWS)
        )

    def _layout(self) -> int:
        """Every window may have one of its own."""
        front = self._user32.GetForegroundWindow()
        thread = self._user32.GetWindowThreadProcessId(front, None)
        return self._user32.GetKeyboardLayout(thread) or 0

    def _key(self, vk: int, down: bool, layout: int) -> _Input:
        to_scan_code = 4
        scan = 0 if vk == _PRINT_SCREEN else (
            self._user32.MapVirtualKeyExW(vk, to_scan_code, layout))
        flags = 0 if down else _KEY_UP
        if vk in _EXTENDED or scan >> 8:
            flags |= _KEY_EXTENDED
        if scan:   # games and remote desktops read only this
            flags |= _KEY_SCANCODE
        return _Input(_KEYBOARD, _Either(key=_KeyInput(vk, scan & 0xFF, flags, 0, MARK)))

    # --- other programs ---

    def lend_foreground(self) -> None:
        """Lets the next program that asks come in front. Windows grants that only to whoever has
        made the last input, so a movement of nothing goes first."""
        any_program = 0xFFFF_FFFF
        self.move_by(0, 0)
        self._user32.AllowSetForegroundWindow(any_program)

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
        # Each release once: a window of higher rights in front refuses them for as long as it stays.
        self._owed = list({bytes(event): event for event in due if _releases(event)}.values())
        return False


def _releases(event: _Input) -> bool:
    if event.type == _KEYBOARD:
        return bool(event.key.flags & _KEY_UP)
    return any(event.mouse.flags == up for _, up in _BUTTONS.values())


def _finger(contact: Contact) -> _TouchInfo:
    number, step, x, y = contact
    place = wintypes.POINT(x, y)
    return _TouchInfo(_PointerInfo(kind=_TOUCH, number=number, flags=_STEPS[step], place=place))


def _mouse(flags: int, dx: int = 0, dy: int = 0, data: int = 0) -> _Input:
    fields = _MouseInput(dx, dy, data & 0xFFFF_FFFF, flags, 0, MARK)
    return _Input(_MOUSE, _Either(mouse=fields))
