"""What a finger on the touchpad can feel of this PC: a window that snaps to an edge, a place where
the thing in hand can be dropped, a slider that has come to its end. Nothing else, or it would mean
nothing.

Windows tells all three by itself; nobody here looks again and again. The thread `feel` exists only
while a phone that wants it shows its touchpad. The module can be imported anywhere, but
`WindowsSense` works only on Windows.
"""
from __future__ import annotations

import asyncio
import ctypes
import logging
import threading
import time
from collections.abc import Callable
from ctypes import wintypes
from typing import Any, Protocol

from .protocol import Rect

log = logging.getLogger(__name__)

SNAP, DROP, EDGE = "snap", "drop", "edge"
APART_S = 0.3
STOP_S = 0.5

Tell = Callable[[str], None]


class Sense(Protocol):
    """Windows' side. `tell` is called on the loop that has started it."""

    def start(self, tell: Tell) -> None: ...

    def hold(self, down: bool) -> None: ...

    def stop(self) -> None: ...


class Feel:
    """Which phones want it, and not too much of it."""

    def __init__(self, sense: Sense, clock: Callable[[], float] = time.monotonic) -> None:
        self._sense = sense
        self._clock = clock
        self._wanting: dict[str, Tell] = {}
        self._holding: str | None = None
        self._told: dict[str, float] = {}

    def want(self, phone: str, tell: Tell | None) -> None:
        was_wanted = bool(self._wanting)
        if tell is None:
            self.hold(phone, False)
            self._wanting.pop(phone, None)
        else:
            self._wanting[phone] = tell
        if self._wanting and not was_wanted:
            self._sense.start(self._happened)
        elif was_wanted and not self._wanting:
            self._sense.stop()

    def hold(self, phone: str, down: bool) -> None:
        """This phone holds the left button, so it is the one that drags."""
        if phone not in self._wanting or down == (self._holding == phone):
            return
        self._holding = phone if down else None
        self._sense.hold(down)

    def stop(self) -> None:
        for phone in tuple(self._wanting):
            self.want(phone, None)

    def _happened(self, kind: str) -> None:
        now = self._clock()
        if now - self._told.get(kind, -APART_S) < APART_S:
            return
        self._told[kind] = now
        for phone, tell in tuple(self._wanting.items()):
            if self._holding in (None, phone):
                tell(kind)


# --- what an event means ---

def is_resize(before: Rect | None, after: Rect) -> bool:
    """One side of a window that stays at its edge was pulled, so it has not come there just now."""
    return before is not None and sum(old != new for old, new in zip(before, after, strict=True)) == 1


NO, YES, OTHER = "no", "yes", "other"            # what the pointer says while something is dragged
_NO_ENTRY = 32_648                                # IDC_NO
_OLE = {1: NO, 2: YES, 3: YES, 4: YES}            # the pointers inside ole32.dll


def grip(module: str, number: int) -> str:
    """From where a pointer comes. Most programs drag with those of OLE."""
    if module.lower().endswith("ole32.dll"):
        return _OLE.get(number, OTHER)
    return NO if number == _NO_ENTRY else OTHER


def can_drop_now(before: str, now: str) -> bool:
    """Explorer shows no plus and no arrow of its own, but its "no entry" goes away."""
    return (now == YES and before != YES) or (before == NO and now != NO)


def is_at_end(value: float, low: float, high: float) -> bool:
    return low < high and (value <= low or value >= high)


# --- Windows ---

_MOVE_STARTS, _MOVE_ENDS, _NAME_CHANGES, _VALUE_CHANGES = 0x000A, 0x000B, 0x800C, 0x800E
_THE_POINTER = -9                                 # OBJID_CURSOR
_QUIT, _HOLD = 0x0012, 0x8001                     # WM_QUIT, and one of our own
_VALUE, _LOWEST, _HIGHEST = 30_047, 30_049, 30_050         # UIA_RangeValue…PropertyId


class _PointerInfo(ctypes.Structure):
    """CURSORINFO"""

    _fields_ = [
        ("size", wintypes.DWORD), ("flags", wintypes.DWORD), ("cursor", wintypes.HANDLE),
        ("at", wintypes.POINT),
    ]


class _IconInfo(ctypes.Structure):
    """ICONINFOEXW"""

    _fields_ = [
        ("size", wintypes.DWORD), ("is_icon", wintypes.BOOL), ("hot_x", wintypes.DWORD),
        ("hot_y", wintypes.DWORD), ("mask", wintypes.HBITMAP), ("colour", wintypes.HBITMAP),
        ("number", wintypes.WORD), ("module", wintypes.WCHAR * 260),
        ("name", wintypes.WCHAR * 260),
    ]


class WindowsSense:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._gdi32: Any = ctypes.WinDLL("gdi32")
        self._kernel32: Any = ctypes.WinDLL("kernel32")
        self._listener: Any = ctypes.WINFUNCTYPE(
            None, wintypes.HANDLE, wintypes.DWORD, wintypes.HWND, wintypes.LONG, wintypes.LONG,
            wintypes.DWORD, wintypes.DWORD,
        )
        self._declare()
        self._heard: Any = self._listener(self._on_event)   # Windows keeps only the bare address
        self._thread: threading.Thread | None = None
        self._number = 0
        self._ready = threading.Event()
        self._loop: asyncio.AbstractEventLoop
        self._tell: Tell
        # Of the thread `feel` alone
        self._drag: list[int] = []                # the hooks that are there only while one drags
        self._before: Rect | None = None          # the window's place before it was moved
        self._grip = OTHER
        self._began = wintypes.POINT()
        self._slider: Any = None                  # None: not looked for yet; False: there is none
        self._was_at_end = False
        self._automation: Any = None

    def _declare(self) -> None:
        user32 = self._user32
        window, number = wintypes.HWND, wintypes.DWORD
        for function, result, arguments in (
            (user32.SetWinEventHook, wintypes.HANDLE,
             (number, number, wintypes.HMODULE, self._listener, number, number, number)),
            (user32.UnhookWinEvent, wintypes.BOOL, (wintypes.HANDLE,)),
            (user32.GetMessageW, wintypes.BOOL,
             (ctypes.c_void_p, window, wintypes.UINT, wintypes.UINT)),
            (user32.PeekMessageW, wintypes.BOOL,
             (ctypes.c_void_p, window, wintypes.UINT, wintypes.UINT, wintypes.UINT)),
            (user32.PostThreadMessageW, wintypes.BOOL,
             (number, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)),
            (user32.IsWindowArranged, wintypes.BOOL, (window,)),
            (user32.GetWindowRect, wintypes.BOOL, (window, ctypes.POINTER(wintypes.RECT))),
            (user32.GetCursorInfo, wintypes.BOOL, (ctypes.POINTER(_PointerInfo),)),
            (user32.GetIconInfoExW, wintypes.BOOL, (wintypes.HANDLE, ctypes.POINTER(_IconInfo))),
            (self._gdi32.DeleteObject, wintypes.BOOL, (wintypes.HGDIOBJ,)),
            (self._kernel32.GetCurrentThreadId, number, ()),
        ):
            function.restype, function.argtypes = result, arguments

    # --- from the loop ---

    def start(self, tell: Tell) -> None:
        self._loop, self._tell = asyncio.get_running_loop(), tell
        self._ready.clear()
        self._thread = threading.Thread(target=self._run, name="feel", daemon=True)
        self._thread.start()

    def hold(self, down: bool) -> None:
        if self._ready.wait(STOP_S):
            self._user32.PostThreadMessageW(self._number, _HOLD, down, 0)

    def stop(self) -> None:
        if self._thread is not None and self._ready.wait(STOP_S):
            self._user32.PostThreadMessageW(self._number, _QUIT, 0, 0)
            self._thread.join(STOP_S)
        self._thread = None

    # --- the thread `feel` ---

    def _run(self) -> None:
        message = wintypes.MSG()
        self._user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 0)   # makes the thread's queue
        self._number = self._kernel32.GetCurrentThreadId()
        moves = self._listen(_MOVE_STARTS, _MOVE_ENDS)
        self._ready.set()
        # The events arrive inside GetMessageW.
        while self._user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            if message.message == _HOLD:
                self._on_hold(bool(message.wParam))
        self._on_hold(False)
        self._user32.UnhookWinEvent(moves)

    def _listen(self, first: int, last: int) -> int:
        out_of_context = 0
        hook: int = self._user32.SetWinEventHook(
            first, last, None, self._heard, 0, 0, out_of_context)
        return hook

    def _on_hold(self, down: bool) -> None:
        """Pointers and values change all the time, so they are listened to only in a drag."""
        for hook in self._drag:
            self._user32.UnhookWinEvent(hook)
        self._drag = []
        self._slider = None
        if down:
            self._grip, self._began = self._pointer()
            self._drag = [self._listen(kind, kind) for kind in (_NAME_CHANGES, _VALUE_CHANGES)]

    def _on_event(
        self, _hook: int, event: int, window: int, target: int, _child: int, _thread: int, _at: int,
    ) -> None:
        try:
            if event == _MOVE_STARTS:
                self._before = self._place(window)
            elif event == _MOVE_ENDS:
                after = self._place(window)
                is_there = after is not None and self._user32.IsWindowArranged(window)
                if after and is_there and not is_resize(self._before, after):
                    self._happened(SNAP)
            elif event == _NAME_CHANGES and target == _THE_POINTER:
                before, (self._grip, _) = self._grip, self._pointer()
                if can_drop_now(before, self._grip):
                    self._happened(DROP)
            elif event == _VALUE_CHANGES:
                self._look_at_slider()
        except Exception:                         # it would end in Windows' code, and be lost there
            log.exception("an event of the desktop")

    def _happened(self, kind: str) -> None:
        self._loop.call_soon_threadsafe(self._tell, kind)

    def _place(self, window: int) -> Rect | None:
        rect = wintypes.RECT()
        if not self._user32.GetWindowRect(window, ctypes.byref(rect)):
            return None
        return rect.left, rect.top, rect.right, rect.bottom

    def _pointer(self) -> tuple[str, wintypes.POINT]:
        now = _PointerInfo(size=ctypes.sizeof(_PointerInfo))
        about = _IconInfo(size=ctypes.sizeof(_IconInfo))
        if not self._user32.GetCursorInfo(ctypes.byref(now)):
            return OTHER, wintypes.POINT()
        if not self._user32.GetIconInfoExW(now.cursor, ctypes.byref(about)):
            return OTHER, now.at
        for picture in (about.mask, about.colour):   # copies that are ours to throw away
            if picture:
                self._gdi32.DeleteObject(picture)
        return grip(about.module, about.number), now.at

    def _look_at_slider(self) -> None:
        """Something has changed its value. It counts when the drag has begun on a slider."""
        if self._slider is None:
            self._slider = self._slider_there()
            if self._slider:
                self._was_at_end = is_at_end(*self._slider_now())
        if not self._slider:
            return
        is_there = is_at_end(*self._slider_now())
        if is_there and not self._was_at_end:
            self._happened(EDGE)
        self._was_at_end = is_there

    def _slider_there(self) -> Any:
        from .automation import COMError, connect
        if self._automation is None:
            self._automation = connect()
        try:
            element = self._automation.ElementFromPoint(self._began)
            low, high = (element.GetCurrentPropertyValue(which) for which in (_LOWEST, _HIGHEST))
            return element if isinstance(low, float) and isinstance(high, float) else False
        except (COMError, ValueError):            # gone, silent, or nothing there
            return False

    def _slider_now(self) -> tuple[float, float, float]:
        from .automation import COMError
        try:
            value, low, high = (self._slider.GetCurrentPropertyValue(which)
                                for which in (_VALUE, _LOWEST, _HIGHEST))
            return float(value), float(low), float(high)
        except COMError:
            self._slider = False
            return 0.0, 0.0, 0.0
