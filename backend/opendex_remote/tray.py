"""The sign beside the clock that a phone is connected, and the one window through which Windows
speaks to this process: sleep, the end of the session, an installer that wants it closed.

It is not OpenDeX's own icon, because a phone may act on this PC while OpenDeX is closed: whoever
sits here sees it in any case and can end it with one click.
"""
from __future__ import annotations

import asyncio
import ctypes
import json
import logging
import os
import sys
import threading
from collections.abc import Sequence
from ctypes import wintypes
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from .halo import FRAME_MS, Halo

if TYPE_CHECKING:
    from .app import Remote

log = logging.getLogger(__name__)

# OpenDeX's interface leaves its words there in the language that it speaks (src-tauri/texts.rs).
def _settings() -> Path:
    """Where this system keeps the settings of programs."""
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA", ""))
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support"
    return Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")


TEXTS_FILE = _settings() / "com.opendex.desktop" / "shell-texts.json"
ENGLISH = {
    "remote_connected": "Phone connected: {name}",
    "remote_cut": "Disconnect",
    "remote_forbid": "Don't allow this phone",
    "remote_open": "Open OpenDeX",
    "remote_file": "From the phone: {name}",
    "remote_files": "{count} files from the phone",
    "remote_text": "The text from the phone is on the clipboard",
}

STOP_S = 2.5
SLEEP_S = 1.0

_DESTROY, _CLOSE, _ENDSESSION = 0x0002, 0x0010, 0x0016
_CONTEXTMENU, _POWER, _NULL = 0x007B, 0x0218, 0x0000
# Our own, from WM_APP on.
_ICON, _SHOW, _STOP, _HALO, _NEWS = 0x8001, 0x8002, 0x8003, 0x8004, 0x8005
_TIMER = 0x0113
_SELECT, _KEYSELECT, _NEWS_CLICKED = 0x0400, 0x0401, 0x0405
_SUSPEND, _RESUME = 0x0004, 0x0012
_ADD, _MODIFY, _DELETE, _SETVERSION = 0, 1, 2, 4
_MESSAGE, _PICTURE, _TIP, _INFO, _SHOW_TIP = 0x01, 0x02, 0x04, 0x10, 0x80


class Shown(NamedTuple):
    """A connected phone."""

    id: str
    name: str
    control: bool


class Item(NamedTuple):
    """`act` is None for a heading."""

    text: str
    act: str | None = None
    phone: str = ""


class Texts:
    """Read anew whenever OpenDeX has written the file again."""

    def __init__(self, path: Path = TEXTS_FILE) -> None:
        self._path = path
        self._written = (0, 0)
        self._said: dict[str, Any] = {}

    def __getitem__(self, key: str) -> str:
        try:
            about = self._path.stat()
            written = about.st_mtime_ns, about.st_size     # two files of one moment have the same time
            if written != self._written:
                self._written = written
                said = json.loads(self._path.read_text("utf-8"))
                self._said = said if isinstance(said, dict) else {}
        except (OSError, ValueError):          # OpenDeX has never run, or is writing just now
            self._said, self._written = {}, (0, 0)
        return str(self._said.get(key) or ENGLISH[key])


def menu(phones: Sequence[Shown], texts: Texts) -> list[Item]:
    items = []
    for phone in phones:
        if len(phones) > 1:
            items.append(Item(phone.name))
        items.append(Item(texts["remote_cut"], "cut", phone.id))
        if phone.control:
            items.append(Item(texts["remote_forbid"], "forbid", phone.id))
    return [*items, Item(texts["remote_open"], "open")]


def tip(phones: Sequence[Shown], texts: Texts) -> str:
    names = ", ".join(phone.name for phone in phones)
    return texts["remote_connected"].replace("{name}", names)[:127]


def news(files: Sequence[str], texts: Texts) -> str:
    """What has come from the phone; without a file it was a text."""
    if not files:
        return texts["remote_text"]
    if len(files) == 1:
        return texts["remote_file"].replace("{name}", files[0])[:255]
    return texts["remote_files"].replace("{count}", str(len(files)))


class _IconData(ctypes.Structure):
    """NOTIFYICONDATAW"""

    _fields_ = [
        ("size", wintypes.DWORD), ("window", wintypes.HWND), ("id", wintypes.UINT),
        ("flags", wintypes.UINT), ("message", wintypes.UINT), ("icon", wintypes.HICON),
        ("tip", wintypes.WCHAR * 128), ("state", wintypes.DWORD), ("state_mask", wintypes.DWORD),
        ("info", wintypes.WCHAR * 256), ("version", wintypes.UINT),
        ("info_title", wintypes.WCHAR * 64), ("info_flags", wintypes.DWORD),
        ("guid", ctypes.c_byte * 16), ("balloon_icon", wintypes.HICON),
    ]


class Tray:
    """The thread `tray` with its window, which lives as long as the process. The window is a hidden
    top-level one: a window for messages only would hear nothing of sleep, the taskbar or an
    installer."""

    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._shell32: Any = ctypes.WinDLL("shell32", use_last_error=True)
        self._kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
        self._procedure_type: Any = ctypes.WINFUNCTYPE(
            ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
        )
        self._declare()
        self._texts = Texts()
        self._phones: tuple[Shown, ...] = ()
        self._news: tuple[str, ...] = ()       # the files in the last notice
        self._has_icon = False
        self._icon: int | None = None
        self._window: int | None = None
        self._taskbar_created = 0
        self._over = threading.Event()
        self._remote: Remote
        self._loop: asyncio.AbstractEventLoop
        self._thread = threading.Thread(target=self._run, name="tray", daemon=True)

    def _declare(self) -> None:
        user32, shell32 = self._user32, self._shell32
        window, number = wintypes.HWND, wintypes.UINT
        long, pointer = ctypes.c_ssize_t, ctypes.c_void_p
        message = (window, number, wintypes.WPARAM, wintypes.LPARAM)
        for function, result, arguments in (
            (self._kernel32.GetModuleHandleW, wintypes.HMODULE, (wintypes.LPCWSTR,)),
            (self._kernel32.GetModuleFileNameW, wintypes.DWORD,
             (wintypes.HMODULE, wintypes.LPWSTR, wintypes.DWORD)),
            (user32.RegisterClassW, wintypes.ATOM, (pointer,)),
            (user32.CreateWindowExW, window,
             (wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int,
              ctypes.c_int, ctypes.c_int, ctypes.c_int, window, wintypes.HMENU,
              wintypes.HINSTANCE, pointer)),
            (user32.DefWindowProcW, long, message),
            (user32.PostMessageW, wintypes.BOOL, message),
            (user32.DestroyWindow, wintypes.BOOL, (window,)),
            (user32.PostQuitMessage, None, (ctypes.c_int,)),
            (user32.SetTimer, ctypes.c_size_t, (window, ctypes.c_size_t, number, pointer)),
            (user32.KillTimer, wintypes.BOOL, (window, ctypes.c_size_t)),
            (user32.GetMessageW, wintypes.BOOL, (pointer, window, number, number)),
            (user32.DispatchMessageW, long, (pointer,)),
            (user32.RegisterWindowMessageW, number, (wintypes.LPCWSTR,)),
            (user32.LoadIconW, wintypes.HICON, (wintypes.HINSTANCE, pointer)),
            (user32.CreatePopupMenu, wintypes.HMENU, ()),
            (user32.AppendMenuW, wintypes.BOOL,
             (wintypes.HMENU, number, ctypes.c_size_t, wintypes.LPCWSTR)),
            (user32.TrackPopupMenu, wintypes.BOOL,
             (wintypes.HMENU, number, ctypes.c_int, ctypes.c_int, ctypes.c_int, window, pointer)),
            (user32.DestroyMenu, wintypes.BOOL, (wintypes.HMENU,)),
            (user32.SetForegroundWindow, wintypes.BOOL, (window,)),
            (user32.GetCursorPos, wintypes.BOOL, (ctypes.POINTER(wintypes.POINT),)),
            (shell32.Shell_NotifyIconW, wintypes.BOOL,
             (wintypes.DWORD, ctypes.POINTER(_IconData))),
            (shell32.ExtractIconExW, number,
             (wintypes.LPCWSTR, ctypes.c_int, pointer, pointer, number)),
        ):
            function.restype, function.argtypes = result, arguments

    # --- from the event loop ---

    def start(self, remote: Remote) -> None:
        self._remote = remote
        self._loop = asyncio.get_running_loop()
        self._thread.start()

    def show(self, phones: Sequence[Shown]) -> None:
        """The connected phones. Without one there is no icon."""
        if tuple(phones) != self._phones:
            self._phones = tuple(phones)
            self._post(_SHOW)

    def notify(self, files: Sequence[str]) -> None:
        """A notice of Windows about what has come. Nobody sits at the PC when no phone is there."""
        self._news = tuple(files)
        self._post(_NEWS)

    def halo(self) -> None:
        """From any thread: shows where the pointer is."""
        self._post(_HALO)

    def stop(self) -> None:
        """Without this the icon would stay until the pointer passes over it."""
        self._over.set()
        self._post(_STOP)
        self._thread.join(0.5)

    def _post(self, message: int) -> None:
        if self._window:
            self._user32.PostMessageW(self._window, message, 0, 0)

    # --- the thread ---

    def _run(self) -> None:
        class WindowClass(ctypes.Structure):
            _fields_ = [
                ("style", wintypes.UINT), ("procedure", self._procedure_type),
                ("class_extra", ctypes.c_int), ("window_extra", ctypes.c_int),
                ("instance", wintypes.HINSTANCE), ("icon", wintypes.HICON),
                ("cursor", wintypes.HANDLE), ("background", wintypes.HBRUSH),
                ("menu", wintypes.LPCWSTR), ("name", wintypes.LPCWSTR),
            ]

        user32, name = self._user32, "OpenDeXRemote"
        instance = self._kernel32.GetModuleHandleW(None)
        # Held here for as long as the window lives: Windows keeps only the bare address.
        procedure = self._procedure_type(self._on_message)
        about = WindowClass(procedure=procedure, instance=instance, name=name)
        user32.RegisterClassW(ctypes.byref(about))
        self._icon = self._load_icon()
        self._taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")
        self._window = user32.CreateWindowExW(
            0, name, name, 0, 0, 0, 0, 0, None, None, instance, None)
        if not self._window:
            log.error("no window for the icon: %d", ctypes.get_last_error())
            return
        self._halo = Halo(user32, self._shell32, instance)
        self._draw()                           # a phone may have come before the window
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            user32.DispatchMessageW(ctypes.byref(message))
        self._window = None

    def _on_message(self, window: int, message: int, first: int, second: int) -> int:
        if message == _ICON:
            if second & 0xFFFF in (_CONTEXTMENU, _SELECT, _KEYSELECT):
                self._open_menu(window)
            elif second & 0xFFFF == _NEWS_CLICKED and self._news:
                asyncio.run_coroutine_threadsafe(self._remote.choose("files", ""), self._loop)
        elif message == _NEWS:
            if self._has_icon:
                self._tell_shell(_MODIFY, news(self._news, self._texts))
        elif message == _SHOW:
            self._draw()
        elif message == _HALO:
            if self._halo.show():
                self._user32.SetTimer(window, 1, FRAME_MS, None)
        elif message == _TIMER:
            if not self._halo.frame():
                self._user32.KillTimer(window, 1)
        elif message == self._taskbar_created:   # the taskbar crashed and is new
            self._has_icon = False
            self._draw()
        elif message == _POWER and first == _SUSPEND:
            # Windows waits for this answer before it sleeps, but not for long.
            told = asyncio.run_coroutine_threadsafe(self._remote.fall_asleep(), self._loop)
            try:
                told.result(SLEEP_S)
            except TimeoutError:
                log.warning("asleep before the phones were told")
        elif message == _POWER and first == _RESUME:
            self._loop.call_soon_threadsafe(self._remote.wake_up)
        elif message == _CLOSE:                  # from an installer or the Task Manager
            self._loop.call_soon_threadsafe(self._remote.over.set)
        elif message == _ENDSESSION and first:
            self._loop.call_soon_threadsafe(self._remote.over.set)
            self._over.wait(STOP_S)              # Windows ends the process once this returns
        elif message == _STOP:
            self._phones = ()
            self._draw()
            self._user32.DestroyWindow(window)
        elif message == _DESTROY:
            self._user32.PostQuitMessage(0)
        else:
            return int(self._user32.DefWindowProcW(window, message, first, second))
        return 1 if message == _POWER else 0

    def _draw(self) -> None:
        if not self._phones:
            if self._has_icon:
                self._has_icon = False
                self._tell_shell(_DELETE)
            return
        act = _MODIFY if self._has_icon else _ADD
        if self._tell_shell(act) and act == _ADD:
            self._has_icon = True
            self._tell_shell(_SETVERSION)

    def _tell_shell(self, act: int, info: str = "") -> bool:
        data = _IconData(
            size=ctypes.sizeof(_IconData), window=self._window, id=1,
            flags=_MESSAGE | _PICTURE | _TIP | _SHOW_TIP | (_INFO if info else 0), message=_ICON,
            icon=self._icon, tip=tip(self._phones, self._texts), info=info, info_title="OpenDeX",
            version=4,
        )
        done = bool(self._shell32.Shell_NotifyIconW(act, ctypes.byref(data)))
        if not done:
            log.warning("the taskbar refused the icon (%d)", act)   # and tells when it is there
        return done

    def _load_icon(self) -> int:
        """The program's own; without one, as in development, the plain one of Windows."""
        path, small = ctypes.create_unicode_buffer(1_024), wintypes.HICON()
        self._kernel32.GetModuleFileNameW(None, path, len(path))
        self._shell32.ExtractIconExW(path, 0, None, ctypes.byref(small), 1)
        plain = 32_512
        return small.value or int(self._user32.LoadIconW(None, plain))

    def _open_menu(self, window: int) -> None:
        user32, items = self._user32, menu(self._phones, self._texts)
        heading, choice_back = 0x0002, 0x0100
        handle = user32.CreatePopupMenu()
        for number, item in enumerate(items, 1):
            user32.AppendMenuW(handle, 0 if item.act else heading, number, _escaped(item.text))
        at = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(at))
        user32.SetForegroundWindow(window)       # or a click elsewhere would not close it
        chosen = user32.TrackPopupMenu(handle, choice_back, at.x, at.y, 0, window, None)
        user32.PostMessageW(window, _NULL, 0, 0)
        user32.DestroyMenu(handle)
        if chosen:
            item = items[chosen - 1]
            asyncio.run_coroutine_threadsafe(
                self._remote.choose(item.act, item.phone), self._loop)


def _escaped(text: str) -> str:
    """A menu underlines the letter after an ampersand; a phone's name may have one."""
    return text.replace("&", "&&")
