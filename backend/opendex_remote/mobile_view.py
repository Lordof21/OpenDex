"""Gives a window the shape of the phone while the phone shows it, and puts it back afterwards.

What a window was like before is on the disk until it is back: a process that ends in between makes
up for it at its next start.
"""
from __future__ import annotations

import asyncio
import ctypes
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
from pathlib import Path
from typing import Any, NamedTuple, Protocol

from .protocol import Problem, Rect
from .windows import Window

log = logging.getLogger(__name__)

PATH = Path.home() / ".opendex" / "remote" / "view.json"
NARROW = 500                           # of the shorter side: what most programs still agree to

_FRAME_BOUNDS = 9                      # DWMWA_EXTENDED_FRAME_BOUNDS
_NEAREST_MONITOR = 2
_NORMAL, _RESTORE = 1, 9               # SW_SHOWNORMAL, SW_RESTORE
_NO_ORDER, _NO_ACTIVATE = 0x0004, 0x0010
_NO_MOVE, _NO_SIZE = 0x0002, 0x0001
_TOPMOST, _NOT_TOPMOST = -1, -2
_EX_STYLE, _ALWAYS_ON_TOP = -20, 0x0008
_MINIMIZED, _MAXIMIZED, _THEN_MAXIMIZED = 2, 3, 0x0002     # SW_SHOW…, WPF_RESTORETOMAXIMIZED

DOWN: Rect = (0, 0, 0, 0)              # the place of a window in the taskbar


class Around(NamedTuple):
    """The monitor of a window."""

    work: Rect                         # without the taskbar
    scale: float


class Before(NamedTuple):
    """A window as its user had it, in Windows' own words (WINDOWPLACEMENT)."""

    handle: int
    pid: int
    show: int
    minimized: tuple[int, int]
    maximized: tuple[int, int]
    normal: Rect
    place: Rect                        # where it really is: Windows has no word for "at the edge"


class Places(Protocol):
    def around(self, handle: int) -> Around: ...

    def seen(self, handle: int) -> Rect | None: ...    # `DOWN` when it is minimized

    def before(self, window: Window) -> Before: ...

    def bring(self, handle: int) -> None: ...

    def put(self, handle: int, to: Rect) -> None: ...

    def back(self, before: Before, down: bool) -> None: ...

    def is_there(self, handle: int, pid: int) -> bool: ...


def target(area: tuple[int, int], now: Rect, around: Around) -> Rect:
    """Where the window goes: as wide as 500 pixels of a usual screen when the phone stands, as high
    when it lies, and the other way in the phone's proportion as far as the monitor allows."""
    width, height = area
    left, top, right, bottom = around.work
    narrow = round(NARROW * around.scale)
    if height >= width:
        size = narrow, round(narrow * height / width)
    else:
        size = round(narrow * width / height), narrow
    wide, high = min(size[0], right - left), min(size[1], bottom - top)
    x = min(max(now[0], left), right - wide)
    y = min(max(now[1], top), bottom - high)
    return x, y, x + wide, y + high


class MobileView:
    """One window at a time. Belongs to the event loop; Windows is asked on a thread of its own,
    because a program that is busy may take its time to change its size."""

    def __init__(self, places: Places, path: Path = PATH) -> None:
        self._places = places
        self._path = path
        self._thread = ThreadPoolExecutor(1, "places")
        self._before: Before | None = None
        self._given: Rect | None = None

    async def bring(self, window: Window) -> None:
        """In front, and not minimized. What it was like is kept only by `enter`."""
        await self._do(self._places.bring, window.handle)

    async def enter(self, window: Window, area: tuple[int, int]) -> Rect:
        """Where the window is afterwards. A program may not agree to every size."""
        if self._before is not None and self._before.handle != window.handle:
            await self.leave()
        if self._before is None:
            before = await self._do(self._places.before, window)
            await asyncio.to_thread(self._keep, before)
            self._before = before
            await self._do(self._places.bring, window.handle)
        return await self.resize(area)

    async def resize(self, area: tuple[int, int]) -> Rect:
        """The phone was turned. What the window was like at first does not change."""
        assert self._before is not None
        handle = self._before.handle
        now = await self._do(self._places.seen, handle)
        if now is None:
            raise Problem("window_gone")
        to = target(area, now, await self._do(self._places.around, handle))
        await self._do(self._places.put, handle, to)
        given: Rect | None = await self._do(self._places.seen, handle)
        if given is None:
            raise Problem("window_gone")
        self._given = given
        return given

    async def leave(self) -> None:
        """Puts it back, unless somebody at the PC has moved it meanwhile."""
        before, given = self._before, self._given
        self._before = self._given = None
        if before is None:
            return
        now = await self._do(self._places.seen, before.handle)
        if now is not None and now == given:
            await self._do(self._places.back, before, False)
        elif now == DOWN:
            await self._do(self._places.back, before, True)
        await asyncio.to_thread(self._path.unlink, True)

    async def recover(self) -> None:
        """At the start: the last process did not come to it."""
        try:
            stored = json.loads(await asyncio.to_thread(self._path.read_text, "utf-8"))
            before = _read(stored)
        except FileNotFoundError:
            return
        except (OSError, ValueError, KeyError, TypeError):
            log.warning("view.json is broken")
        else:
            if await self._do(self._places.is_there, before.handle, before.pid):
                await self._do(self._places.back, before, False)
        await asyncio.to_thread(self._path.unlink, True)

    def stop(self) -> None:
        self._thread.shutdown(wait=False)

    async def _do(self, work: Any, *arguments: Any) -> Any:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._thread, work, *arguments)

    def _keep(self, before: Before) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps(before._asdict()), "utf-8")


def _read(stored: dict[str, Any]) -> Before:
    def numbers(name: str, count: int) -> Any:
        found = tuple(int(number) for number in stored[name])
        if len(found) != count:
            raise ValueError(name)
        return found

    return Before(int(stored["handle"]), int(stored["pid"]), int(stored["show"]),
                  numbers("minimized", 2), numbers("maximized", 2),
                  numbers("normal", 4), numbers("place", 4))


class _Placement(ctypes.Structure):
    """WINDOWPLACEMENT"""

    _fields_ = [
        ("length", wintypes.UINT), ("flags", wintypes.UINT), ("show", wintypes.UINT),
        ("minimized", wintypes.POINT), ("maximized", wintypes.POINT), ("normal", wintypes.RECT),
    ]


class _MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("whole", wintypes.RECT), ("work", wintypes.RECT),
        ("flags", wintypes.DWORD),
    ]


class WindowsPlaces:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._shcore: Any = ctypes.WinDLL("shcore")
        self._dwmapi: Any = ctypes.WinDLL("dwmapi")
        user32, window, number = self._user32, wintypes.HWND, ctypes.c_int
        placement = ctypes.POINTER(_Placement)
        for function, result, arguments in (
            (user32.IsWindow, wintypes.BOOL, (window,)),
            (user32.IsIconic, wintypes.BOOL, (window,)),
            (user32.IsZoomed, wintypes.BOOL, (window,)),
            (user32.IsHungAppWindow, wintypes.BOOL, (window,)),
            (user32.ShowWindow, wintypes.BOOL, (window, number)),
            (user32.GetForegroundWindow, window, ()),
            (user32.GetWindowLongW, wintypes.DWORD, (window, number)),
            (user32.SetForegroundWindow, wintypes.BOOL, (window,)),
            (user32.GetWindowRect, wintypes.BOOL, (window, ctypes.POINTER(wintypes.RECT))),
            (user32.GetWindowThreadProcessId, wintypes.DWORD,
             (window, ctypes.POINTER(wintypes.DWORD))),
            (user32.SetWindowPos, wintypes.BOOL,
             (window, window, number, number, number, number, wintypes.UINT)),
            (user32.GetWindowPlacement, wintypes.BOOL, (window, placement)),
            (user32.SetWindowPlacement, wintypes.BOOL, (window, placement)),
            (user32.MonitorFromWindow, wintypes.HMONITOR, (window, wintypes.DWORD)),
            (user32.GetMonitorInfoW, wintypes.BOOL,
             (wintypes.HMONITOR, ctypes.POINTER(_MonitorInfo))),
            (self._shcore.GetDpiForMonitor, ctypes.c_long,
             (wintypes.HMONITOR, number, ctypes.POINTER(wintypes.UINT),
              ctypes.POINTER(wintypes.UINT))),
            (self._dwmapi.DwmGetWindowAttribute, ctypes.c_long,
             (window, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD)),
        ):
            function.restype, function.argtypes = result, arguments

    def around(self, handle: int) -> Around:
        monitor = self._user32.MonitorFromWindow(handle, _NEAREST_MONITOR)
        info = _MonitorInfo(ctypes.sizeof(_MonitorInfo))
        self._user32.GetMonitorInfoW(monitor, ctypes.byref(info))
        dpi = wintypes.UINT(96), wintypes.UINT(96)
        self._shcore.GetDpiForMonitor(monitor, 0, ctypes.byref(dpi[0]), ctypes.byref(dpi[1]))
        return Around(_rect(info.work), dpi[0].value / 96)

    def seen(self, handle: int) -> Rect | None:
        if self._user32.IsIconic(handle):
            return DOWN
        rect = wintypes.RECT()
        failed = self._dwmapi.DwmGetWindowAttribute(
            handle, _FRAME_BOUNDS, ctypes.byref(rect), ctypes.sizeof(rect))
        return None if failed else _rect(rect)

    def before(self, window: Window) -> Before:
        placement = _Placement(ctypes.sizeof(_Placement))
        if not self._user32.GetWindowPlacement(window.handle, ctypes.byref(placement)):
            raise Problem("window_gone")
        minimized, maximized = placement.minimized, placement.maximized
        return Before(window.handle, window.pid, placement.show, (minimized.x, minimized.y),
                      (maximized.x, maximized.y), _rect(placement.normal),
                      _rect(self._outer(window.handle)))

    def bring(self, handle: int) -> None:
        """Whoever calls this has seen to it that Windows lets us (`WinInput.lend_foreground`)."""
        user32 = self._user32
        if user32.IsHungAppWindow(handle):     # every other call would wait for it
            raise Problem("view_failed")
        if user32.IsIconic(handle):
            user32.ShowWindow(handle, _RESTORE)
        user32.SetForegroundWindow(handle)
        if user32.GetForegroundWindow() != handle:
            stays = user32.GetWindowLongW(handle, _EX_STYLE) & _ALWAYS_ON_TOP
            for order in (_TOPMOST,) if stays else (_TOPMOST, _NOT_TOPMOST):
                user32.SetWindowPos(
                    handle, order, 0, 0, 0, 0, _NO_MOVE | _NO_SIZE | _NO_ACTIVATE)

    def put(self, handle: int, to: Rect) -> None:
        """`to` is what is to be seen; Windows also counts the border that nobody sees."""
        if self._user32.IsZoomed(handle):
            self._user32.ShowWindow(handle, _RESTORE)
        outer, seen = self._outer(handle), self.seen(handle) or to
        left, top = to[0] - (seen[0] - outer.left), to[1] - (seen[1] - outer.top)
        right, bottom = to[2] + (outer.right - seen[2]), to[3] + (outer.bottom - seen[3])
        self._user32.SetWindowPos(
            handle, None, left, top, right - left, bottom - top, _NO_ORDER | _NO_ACTIVATE)

    def back(self, before: Before, down: bool) -> None:
        """`down`: somebody has minimized it meanwhile, and it stays so."""
        placement = _Placement(
            ctypes.sizeof(_Placement), _THEN_MAXIMIZED if before.show == _MAXIMIZED else 0,
            _MINIMIZED if down else before.show, before.minimized, before.maximized,
            before.normal)
        self._user32.SetWindowPlacement(before.handle, ctypes.byref(placement))
        if before.show == _NORMAL and not down:
            left, top, right, bottom = before.place
            self._user32.SetWindowPos(before.handle, None, left, top, right - left, bottom - top,
                                      _NO_ORDER | _NO_ACTIVATE)

    def is_there(self, handle: int, pid: int) -> bool:
        owner = wintypes.DWORD()
        self._user32.GetWindowThreadProcessId(handle, ctypes.byref(owner))
        return bool(self._user32.IsWindow(handle)) and owner.value == pid

    def _outer(self, handle: int) -> wintypes.RECT:
        rect = wintypes.RECT()
        self._user32.GetWindowRect(handle, ctypes.byref(rect))
        return rect


def _rect(rect: wintypes.RECT) -> Rect:
    return rect.left, rect.top, rect.right, rect.bottom
