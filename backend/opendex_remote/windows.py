"""The windows that are open on this PC. Only asks Windows, and closes one when the phone wants it.

The module can be imported anywhere, but a `WindowsShell` exists only on Windows.
"""
from __future__ import annotations

import asyncio
import contextlib
import ctypes
import os
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
from typing import Any, NamedTuple, Protocol

from . import programs
from .programs import OPENDEX, OPENDEX_EXE, Program
from .protocol import Problem, Rect

MOST = 59                              # the 60th place is the whole screen's
MOST_KNOWN = 200
TITLE, APP = 120, 60
HIDDEN = 0.1                           # of a window: more than a notification covers

# By the name of the program's file, which differs a little between the systems.
_BROWSERS = frozenset((
    "chrome", "msedge", "firefox", "opera", "brave", "vivaldi",
    "google chrome", "microsoft edge", "safari", "brave browser", "firefox-bin", "firefox-esr",
    "chromium", "chromium-browser", "vivaldi-bin",
))
_SLIDES = frozenset(("powerpnt", "microsoft powerpoint", "keynote"))
# Their picture is black outside of the screen, where the browser lets them protect it.
_PROTECTED = ("netflix", "disney+", "prime video", "hbo max", "apple tv", "blutv", "exxen", "gain")

_THICK_FRAME = 0x0004_0000              # the edges can be dragged
_STYLE, _EX_STYLE, _TOOL_WINDOW, _TRANSPARENT = -16, -20, 0x0080, 0x0020
_TOOLTIPS = frozenset(("tooltips_class32", "SysShadow", "MozillaDropShadowWindowClass"))
_CLOAKED, _FRAME_BOUNDS = 14, 9        # DWMWA_…
_CLOSE = 0x0010
_SLIDE_SHOW = "screenClass"             # of PowerPoint, whatever language it speaks
_NEAREST_MONITOR = 2
_DESKTOP = frozenset(("Progman", "WorkerW"))
# Menus and flyouts that Windows itself calls "PopupHost": they are gone before anybody taps them.
_POPUPS = frozenset(("Xaml_WindowedPopupClass", "Microsoft.UI.Content.PopupWindowSiteBridge"))
_STORE_FRAME, _STORE_APP = "ApplicationFrameWindow", "Windows.UI.Core.CoreWindow"


class Window(NamedTuple):
    handle: int
    pid: int
    title: str
    app: str                           # as its maker calls the program
    file: str                          # the program, in lower case
    is_minimized: bool
    is_black: bool                     # Windows gives nobody its picture
    is_resizable: bool

    @property
    def id(self) -> str:
        return f"w{self.handle:x}"

    @property
    def is_opendex(self) -> bool:
        return self.stem == OPENDEX

    @property
    def stem(self) -> str:
        return self.file.removesuffix(".exe")


def context_of(window: Window) -> str:
    """Which buttons help with it. An app of the phone in an OpenDeX window is `opendex`, and only
    window_list.py knows those."""
    if window.stem in _SLIDES or (
        window.stem in ("soffice.bin", "soffice") and "impress" in window.title.casefold()
    ):
        return "slides"
    return "browser" if window.stem in _BROWSERS else "other"


def is_protected(window: Window) -> bool:
    title = window.title.casefold()
    return window.is_black or (
        window.stem in _BROWSERS and any(name in title for name in _PROTECTED))


class Glance(NamedTuple):
    """The window at this moment."""

    rect: Rect
    is_minimized: bool
    has_popup: bool                    # a menu, a list or a question of its program lies over it
    is_behind: bool = False            # another program's window hides a good part of it


def hides(over: Rect, rect: Rect) -> bool:
    """Whether that much of `rect` lies under `over` that it cannot be used as a picture of the window."""
    width = min(over[2], rect[2]) - max(over[0], rect[0])
    height = min(over[3], rect[3]) - max(over[1], rect[1])
    whole = (rect[2] - rect[0]) * (rect[3] - rect[1])
    return width > 0 and height > 0 and width * height > whole * HIDDEN


class Shell(Protocol):
    def all(self) -> list[Window]: ...

    def glance(self, window: Window) -> Glance | None: ...

    def slide_show(self, window: Window) -> Window | None: ...

    def still(self, window: Window | None, width: int) -> bytes | None: ...

    def icon(self, window: Window) -> bytes | None: ...

    def close(self, window: Window) -> None: ...


class Windows:
    """Belongs to the event loop. A window that does not answer may hold up the pictures, never the
    list."""

    def __init__(self, shell: Shell) -> None:
        self._shell = shell
        self._asking = ThreadPoolExecutor(1, "win")
        self._drawing = ThreadPoolExecutor(1, "stills")
        self._seen: dict[str, Window] = {}

    async def look(self) -> list[Window]:
        """From the front to the back."""
        loop = asyncio.get_running_loop()
        windows = await loop.run_in_executor(self._asking, self._shell.all)
        self._seen = {window.id: window for window in windows}
        return windows

    async def find(self, number: str) -> Window:
        """As it is now. Windows gives the number of a closed window away again, so its process has
        to be the same as in the phone's list."""
        before = self._seen.get(number)
        now = next((window for window in await self.look() if window.id == number), None)
        if before is None or now is None or before.pid != now.pid:
            raise Problem("window_gone")
        return now

    async def glance(self, window: Window) -> Glance:
        """Raises `window_gone`."""
        loop = asyncio.get_running_loop()
        glance = await loop.run_in_executor(self._asking, self._shell.glance, window)
        if glance is None:
            raise Problem("window_gone")
        return glance

    async def slide_show(self, window: Window) -> Window | None:
        """The slides that this program shows on a whole screen, in a window beside the one where they are made."""
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._asking, self._shell.slide_show, window)

    async def still(self, window: Window | None, width: int) -> bytes | None:
        """A JPEG of the window, or of the whole screen."""
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._drawing, self._shell.still, window, width)

    async def icon(self, window: Window) -> bytes | None:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._drawing, self._shell.icon, window)

    async def close(self, number: str) -> None:
        """Asks it to close, as its own X does: it may still want to save something."""
        self._shell.close(await self.find(number))

    def stop(self) -> None:
        for thread in (self._asking, self._drawing):
            thread.shutdown(wait=False, cancel_futures=True)


class _MonitorInfo(ctypes.Structure):
    """MONITORINFO"""

    _fields_ = [("size", wintypes.DWORD), ("whole", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]


class WindowsShell:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._dwmapi: Any = ctypes.WinDLL("dwmapi")
        self._visitor: Any = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        self._known: dict[tuple[int, int], Program | None] = {}
        self._declare()

    def _declare(self) -> None:
        user32, window = self._user32, wintypes.HWND
        number = ctypes.POINTER(wintypes.DWORD)
        for function, result, arguments in (
            (user32.EnumWindows, wintypes.BOOL, (self._visitor, wintypes.LPARAM)),
            (user32.IsWindowVisible, wintypes.BOOL, (window,)),
            (user32.IsIconic, wintypes.BOOL, (window,)),
            (user32.GetWindowTextW, ctypes.c_int, (window, wintypes.LPWSTR, ctypes.c_int)),
            (user32.GetWindowTextLengthW, ctypes.c_int, (window,)),
            (user32.GetClassNameW, ctypes.c_int, (window, wintypes.LPWSTR, ctypes.c_int)),
            (user32.GetWindowLongW, wintypes.DWORD, (window, ctypes.c_int)),
            (user32.GetWindowThreadProcessId, wintypes.DWORD, (window, number)),
            (user32.GetWindowDisplayAffinity, wintypes.BOOL, (window, number)),
            (user32.FindWindowExW, window, (window, window, wintypes.LPCWSTR, wintypes.LPCWSTR)),
            (user32.MonitorFromWindow, wintypes.HMONITOR, (window, wintypes.DWORD)),
            (user32.GetMonitorInfoW, wintypes.BOOL,
             (wintypes.HMONITOR, ctypes.POINTER(_MonitorInfo))),
            (user32.PostMessageW, wintypes.BOOL,
             (window, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)),
            (self._dwmapi.DwmGetWindowAttribute, ctypes.c_long,
             (window, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD)),
        ):
            function.restype, function.argtypes = result, arguments

    def all(self) -> list[Window]:
        found: list[Window] = []

        def visit(handle: int, _: int) -> bool:
            window = self._look_at(handle)
            if window is not None:
                found.append(window)
            return len(found) < MOST

        self._user32.EnumWindows(self._visitor(visit), 0)
        return found

    def glance(self, window: Window) -> Glance | None:
        pid = wintypes.DWORD()
        thread = self._user32.GetWindowThreadProcessId(window.handle, ctypes.byref(pid))
        if not thread:
            return None
        rect = self.frame(window.handle)
        return Glance(rect, bool(self._user32.IsIconic(window.handle)),
                      *self._above(window.handle, thread, pid.value, rect))

    def slide_show(self, window: Window) -> Window | None:
        """By its program and not by its process: a protected file is open in a process of its own. PowerPoint's own is
        preferred to any other window on a whole screen, which may be the speaker's notes."""
        if self._kind(window.handle) == _SLIDE_SHOW:
            return None
        found = [other for other in self.all()
                 if other.stem == window.stem and other.handle != window.handle and not other.is_minimized
                 and (self._kind(other.handle) == _SLIDE_SHOW or self._fills_screen(other))]
        found.sort(key=lambda other: self._kind(other.handle) != _SLIDE_SHOW)
        return found[0] if found else None

    def _fills_screen(self, window: Window) -> bool:
        """The taskbar's place too, which a maximized window leaves free, and without edges to drag."""
        info = _MonitorInfo(size=ctypes.sizeof(_MonitorInfo))
        self._user32.GetMonitorInfoW(
            self._user32.MonitorFromWindow(window.handle, _NEAREST_MONITOR), ctypes.byref(info))
        whole = info.whole
        return not window.is_resizable and (
            self.frame(window.handle) == (whole.left, whole.top, whole.right, whole.bottom))

    def _above(self, handle: int, thread: int, pid: int, rect: Rect) -> tuple[bool, bool]:
        """What lies over it: a window of the same thread, which a capture of the window alone would not have; and another
        program's window, which a picture of its place on the screen would show instead."""
        has_popup = is_behind = False

        def visit(other: int, _: int) -> bool:
            nonlocal has_popup, is_behind
            if other == handle:                # what comes now lies below it
                return False
            has_popup = has_popup or self._is_popup(other, thread, rect)
            is_behind = is_behind or self._hides(other, pid, rect)
            return not (has_popup and is_behind)

        self._user32.EnumWindows(self._visitor(visit), 0)
        return has_popup, is_behind

    def _hides(self, other: int, pid: int, rect: Rect) -> bool:
        """A note in the corner does not, and neither does what lets clicks through."""
        user32 = self._user32
        if not user32.IsWindowVisible(other) or user32.IsIconic(other):
            return False
        if not hides(self.frame(other), rect) or self._is_cloaked(other):
            return False
        if user32.GetWindowLongW(other, _EX_STYLE) & (_TOOL_WINDOW | _TRANSPARENT):
            return False
        kind = self._kind(other)
        return kind not in _DESKTOP | _POPUPS and self._pid(other, kind) not in (pid, os.getpid()) and (
            user32.GetWindowTextLengthW(other) > 0)

    def _is_popup(self, other: int, thread: int, rect: Rect) -> bool:
        user32 = self._user32
        if user32.GetWindowThreadProcessId(other, None) != thread or (
            not user32.IsWindowVisible(other) or self._is_cloaked(other)
        ):
            return False
        # For a tooltip or a shadow the picture need not change.
        lets_through = user32.GetWindowLongW(other, _EX_STYLE) & _TRANSPARENT
        if lets_through or self._kind(other) in _TOOLTIPS:
            return False
        left, top, right, bottom = self.frame(other)
        return min(right, rect[2]) - max(left, rect[0]) > 1 and (
            min(bottom, rect[3]) - max(top, rect[1]) > 1)

    def close(self, window: Window) -> None:
        self._user32.PostMessageW(window.handle, _CLOSE, 0, 0)

    def still(self, window: Window | None, width: int) -> bytes | None:
        from . import stills               # Pillow: 10 MB that a touchpad never needs

        with contextlib.suppress(OSError):     # no memory: no picture this time
            if window is None:
                return stills.of_screen(width)
            if not window.is_minimized and not window.is_black:
                return stills.of_window(window.handle, self.frame(window.handle), width)
        return None

    def icon(self, window: Window) -> bytes | None:
        from . import stills

        program = self._program(window.handle, window.pid)
        with contextlib.suppress(OSError):
            return stills.of_icon(window.handle, program.path if program else "")
        return None

    def frame(self, handle: int) -> Rect:
        """What is seen of it: around that, Windows keeps a border that nobody sees."""
        rect = wintypes.RECT()
        self._dwmapi.DwmGetWindowAttribute(
            handle, _FRAME_BOUNDS, ctypes.byref(rect), ctypes.sizeof(rect))
        return rect.left, rect.top, rect.right, rect.bottom

    # --- below ---

    def _look_at(self, handle: int) -> Window | None:
        """None for what nobody would call a window."""
        user32 = self._user32
        if not user32.IsWindowVisible(handle) or self._is_cloaked(handle):
            return None
        title = ctypes.create_unicode_buffer(TITLE + 1)
        if not user32.GetWindowTextW(handle, title, len(title)):
            return None
        kind = self._kind(handle)
        style = user32.GetWindowLongW(handle, _STYLE)
        if kind in _DESKTOP | _POPUPS or user32.GetWindowLongW(handle, _EX_STYLE) & _TOOL_WINDOW:
            return None
        pid = self._pid(handle, kind)
        if pid == os.getpid():
            return None
        program = self._program(handle, pid)
        file = program.path.rpartition("\\")[2].lower() if program else ""
        if file == OPENDEX_EXE and title.value == "OpenDeX":        # its desktop, not one of its apps
            return None
        affinity = wintypes.DWORD()
        user32.GetWindowDisplayAffinity(handle, ctypes.byref(affinity))
        return Window(
            handle, pid, title.value, (program.name if program else title.value)[:APP], file,
            bool(user32.IsIconic(handle)), affinity.value != 0,
            bool(style & _THICK_FRAME))

    def _kind(self, handle: int) -> str:
        kind = ctypes.create_unicode_buffer(64)
        self._user32.GetClassNameW(handle, kind, len(kind))
        return kind.value

    def _is_cloaked(self, handle: int) -> bool:
        """On another virtual desktop, or an app from the Store that Windows has put to sleep."""
        cloaked = wintypes.DWORD()
        self._dwmapi.DwmGetWindowAttribute(
            handle, _CLOAKED, ctypes.byref(cloaked), ctypes.sizeof(cloaked))
        return cloaked.value != 0

    def _pid(self, handle: int, kind: str) -> int:
        """An app from the Store lies inside a frame that belongs to Windows."""
        if kind == _STORE_FRAME:
            handle = self._user32.FindWindowExW(handle, None, _STORE_APP, None) or handle
        pid = wintypes.DWORD()
        self._user32.GetWindowThreadProcessId(handle, ctypes.byref(pid))
        return pid.value

    def _program(self, handle: int, pid: int) -> Program | None:
        key = (handle, pid)
        if key not in self._known:
            if len(self._known) >= MOST_KNOWN:
                self._known.clear()
            self._known[key] = programs.look(pid)
        return self._known[key]
