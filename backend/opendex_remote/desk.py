"""What is on this PC's desktop at this moment: which window is in front, whose window the pointer
is over, who has locked it. Only asks Windows and changes nothing.

Each question costs microseconds, so whoever needs an answer asks again: no hook and no thread of
its own is needed to notice a change. Only `caret` may have to wait for another program. The module
can be imported anywhere, but a `Desk` exists only on Windows.
"""
from __future__ import annotations

import asyncio
import ctypes
import sys
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
from typing import Any, NamedTuple

if sys.platform == "win32":
    import winreg

from .cursor import OTHER, SHAPES, PointerNow
from .programs import OPENDEX_EXE
from .protocol import Rect

MOST_KNOWN = 32
CARET_S = 0.25
BESIDE = 24                                    # a box is drawn a little larger than the part that says it takes text

_TOUCHPAD = r"Software\Microsoft\Windows\CurrentVersion\PrecisionTouchPad"
_QUERY_PROCESS, _QUERY_TOKEN = 0x1000, 0x0008
_INTEGRITY = 25                       # TokenIntegrityLevel
_ROOT = 2                             # GA_ROOT
_SESSION_INFO_EX = 25                 # WTSSessionInfoEx
_LOCKED = 0                           # WTS_SESSIONSTATE_LOCK


class Program(NamedTuple):
    name: str                         # of the .exe, in lower case
    higher: bool                      # Windows keeps our input away from it


NOTHING = Program("", False)


class Caret(NamedTuple):
    """What has the keyboard focus, and whether the click was meant for it."""

    editable: bool
    password: bool


def went_into(at: tuple[int, int] | None, box: Rect | None) -> bool:
    """Whether a click at this place was one into this box. Yes where one of the two is not known."""
    if at is None or box is None or box[0] >= box[2] or box[1] >= box[3]:
        return True
    left, top, right, bottom = box
    return left - BESIDE <= at[0] < right + BESIDE and top - BESIDE <= at[1] < bottom + BESIDE


class _Label(ctypes.Structure):
    """TOKEN_MANDATORY_LABEL"""

    _fields_ = [("sid", ctypes.c_void_p), ("attributes", wintypes.DWORD)]


class _CursorInfo(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("flags", wintypes.DWORD), ("cursor", wintypes.HANDLE),
        ("at", wintypes.POINT),
    ]


class Desk:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
        self._advapi32: Any = ctypes.WinDLL("advapi32", use_last_error=True)
        self._wtsapi32: Any = ctypes.WinDLL("wtsapi32", use_last_error=True)
        self._declare()
        self._questions = ThreadPoolExecutor(1, "caret")
        self._known: dict[tuple[int, int], Program] = {}
        self._shapes = {self._user32.LoadCursorW(None, wintypes.LPCWSTR(number)): shape
                        for number, shape in SHAPES.items()}
        self._rights = self._rights_of(self._kernel32.GetCurrentProcess())

    def _declare(self) -> None:
        user32, kernel32, advapi32 = self._user32, self._kernel32, self._advapi32
        numbers = ctypes.POINTER(wintypes.DWORD)
        for function, result, arguments in (
            (user32.GetForegroundWindow, wintypes.HWND, ()),
            (user32.GetWindowThreadProcessId, wintypes.DWORD, (wintypes.HWND, numbers)),
            (user32.WindowFromPoint, wintypes.HWND, (wintypes.POINT,)),
            (user32.GetAncestor, wintypes.HWND, (wintypes.HWND, wintypes.UINT)),
            (user32.GetCursorInfo, wintypes.BOOL, (ctypes.POINTER(_CursorInfo),)),
            (user32.LoadCursorW, wintypes.HANDLE, (wintypes.HINSTANCE, wintypes.LPCWSTR)),
            (kernel32.GetCurrentProcess, wintypes.HANDLE, ()),
            (kernel32.OpenProcess, wintypes.HANDLE,
             (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)),
            (kernel32.CloseHandle, wintypes.BOOL, (wintypes.HANDLE,)),
            (kernel32.QueryFullProcessImageNameW, wintypes.BOOL,
             (wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, numbers)),
            (advapi32.OpenProcessToken, wintypes.BOOL,
             (wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE))),
            (advapi32.GetTokenInformation, wintypes.BOOL,
             (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, numbers)),
            (advapi32.GetSidSubAuthorityCount, ctypes.POINTER(ctypes.c_ubyte),
             (ctypes.c_void_p,)),
            (advapi32.GetSidSubAuthority, numbers, (ctypes.c_void_p, wintypes.DWORD)),
            (self._wtsapi32.WTSQuerySessionInformationW, wintypes.BOOL,
             (wintypes.HANDLE, wintypes.DWORD, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p),
              numbers)),
            (self._wtsapi32.WTSFreeMemory, None, (ctypes.c_void_p,)),
        ):
            function.restype, function.argtypes = result, arguments

    # --- questions ---

    def lock(self) -> str:
        """Who has the desktop while our input is not allowed: the lock screen (`locked`), or a
        question of Windows that only somebody at the PC may answer (`secure`)."""
        this_server, this_session = None, 0xFFFF_FFFF
        info, size = ctypes.c_void_p(), wintypes.DWORD()
        if not self._wtsapi32.WTSQuerySessionInformationW(
            this_server, this_session, _SESSION_INFO_EX, ctypes.byref(info), ctypes.byref(size)
        ):
            return "locked"
        try:
            # WTSINFOEXW: the level, then at 8 the session's number, its state and its flags.
            flags = ctypes.c_long.from_address((info.value or 0) + 16).value
        finally:
            self._wtsapi32.WTSFreeMemory(info)
        return "locked" if flags == _LOCKED else "secure"

    def front_is_higher(self) -> bool:
        """An administrator's window is in front. Windows drops our input without telling us."""
        return self._program(self._user32.GetForegroundWindow()).higher

    def front(self) -> str:
        """The .exe of the window in front, in lower case."""
        return self._program(self._user32.GetForegroundWindow()).name

    def over_opendex(self) -> bool:
        return self._program(self._under_pointer()).name == OPENDEX_EXE

    def looks_around(self) -> bool:
        """A game in an OpenDeX window has caught the pointer: it wants ways and no places."""
        info = _CursorInfo(size=ctypes.sizeof(_CursorInfo))
        shown = 1
        return bool(
            self._user32.GetCursorInfo(ctypes.byref(info)) and not info.flags & shown
            and self._program(self._user32.GetForegroundWindow()).name == OPENDEX_EXE
        )

    def pointer(self) -> PointerNow | None:
        """Where it is and what it looks like. None while the lock screen has it."""
        info = _CursorInfo(size=ctypes.sizeof(_CursorInfo))
        if not self._user32.GetCursorInfo(ctypes.byref(info)):
            return None
        shown = 1
        shape = self._shapes.get(info.cursor, OTHER)
        return PointerNow(info.at.x, info.at.y, shape, bool(info.flags & shown))

    def scrolls_naturally(self) -> bool:
        """The direction that the user chose for this PC's own touchpad; Windows' own if none."""
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _TOUCHPAD) as key:
                return bool(winreg.QueryValueEx(key, "ScrollDirection")[0] == 0)
        except OSError:
            return True

    async def caret(self, at: tuple[int, int] | None = None) -> Caret | None:
        """`at`: where the click was. None when the program in front does not say it in time. Ask only after a phone's click:
        a browser that has been asked keeps a second, slower picture of its page."""
        loop = asyncio.get_running_loop()
        try:
            async with asyncio.timeout(CARET_S):
                return await loop.run_in_executor(self._questions, _look_for_caret, at)
        except TimeoutError:
            return None

    # --- below ---

    def _under_pointer(self) -> int | None:
        info = _CursorInfo(size=ctypes.sizeof(_CursorInfo))
        if not self._user32.GetCursorInfo(ctypes.byref(info)):
            return None
        # What is drawn inside an OpenDeX window belongs to the browser engine's process.
        inner = self._user32.WindowFromPoint(info.at)
        window: int | None = self._user32.GetAncestor(inner, _ROOT) if inner else None
        return window

    def _program(self, window: int | None) -> Program:
        if not window:
            return NOTHING
        number = wintypes.DWORD()
        self._user32.GetWindowThreadProcessId(window, ctypes.byref(number))
        key = (window, number.value)
        if key not in self._known:
            if len(self._known) >= MOST_KNOWN:
                self._known.clear()
            self._known[key] = self._look_at(number.value)
        return self._known[key]

    def _look_at(self, number: int) -> Program:
        process = self._kernel32.OpenProcess(_QUERY_PROCESS, False, number)
        if not process:
            return NOTHING
        try:
            path, size = ctypes.create_unicode_buffer(1_024), wintypes.DWORD(1_024)
            self._kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size))
            rights = self._rights_of(process)
        finally:
            self._kernel32.CloseHandle(process)
        name = path.value.rpartition("\\")[2].lower()
        # A program with higher rights does not even let us read which ones it has.
        return Program(name, rights is None or rights > (self._rights or 0))

    def _rights_of(self, process: int) -> int | None:
        """The integrity level: 0x2000 for a usual program, 0x3000 for an administrator's."""
        token = wintypes.HANDLE()
        if not self._advapi32.OpenProcessToken(process, _QUERY_TOKEN, ctypes.byref(token)):
            return None
        try:
            buffer, size = ctypes.create_string_buffer(128), wintypes.DWORD()
            if not self._advapi32.GetTokenInformation(
                token, _INTEGRITY, buffer, len(buffer), ctypes.byref(size)
            ):
                return None
            sid = _Label.from_buffer(buffer).sid
            last = self._advapi32.GetSidSubAuthorityCount(sid)[0] - 1
            return int(self._advapi32.GetSidSubAuthority(sid, last)[0])
        finally:
            self._kernel32.CloseHandle(token)


def _look_for_caret(at: tuple[int, int] | None) -> Caret | None:
    from .caret import look   # COM belongs to the thread that loads it first, and waits there
    return look(at)
