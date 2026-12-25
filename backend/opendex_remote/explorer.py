"""What Windows itself does with a file, a text or a link that has come from the phone."""
from __future__ import annotations

import contextlib
import ctypes
import os
import subprocess
import time
import uuid
from ctypes import wintypes
from pathlib import Path
from typing import Any

_DOWNLOADS = uuid.UUID("374DE290-123F-4565-9164-39C4925E467B")
_UNICODE_TEXT, _MOVEABLE = 13, 0x0002
_TRIES, _PAUSE_S = 10, 0.05


class WindowsExplorer:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        self._kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
        self._shell32: Any = ctypes.WinDLL("shell32")
        self._ole32: Any = ctypes.WinDLL("ole32")
        pointer = ctypes.c_void_p
        for function, result, arguments in (
            (self._shell32.SHGetKnownFolderPath, ctypes.c_long,
             (pointer, wintypes.DWORD, wintypes.HANDLE, ctypes.POINTER(ctypes.c_wchar_p))),
            (self._ole32.CoTaskMemFree, None, (pointer,)),
            (self._user32.OpenClipboard, wintypes.BOOL, (wintypes.HWND,)),
            (self._user32.EmptyClipboard, wintypes.BOOL, ()),
            (self._user32.SetClipboardData, wintypes.HANDLE, (wintypes.UINT, wintypes.HANDLE)),
            (self._user32.CloseClipboard, wintypes.BOOL, ()),
            (self._kernel32.GlobalAlloc, wintypes.HGLOBAL, (wintypes.UINT, ctypes.c_size_t)),
            (self._kernel32.GlobalLock, pointer, (wintypes.HGLOBAL,)),
            (self._kernel32.GlobalUnlock, wintypes.BOOL, (wintypes.HGLOBAL,)),
            (self._kernel32.GlobalFree, wintypes.HGLOBAL, (wintypes.HGLOBAL,)),
        ):
            function.restype, function.argtypes = result, arguments

    def downloads(self) -> Path:
        """The user may have moved it, so Windows is asked."""
        found = ctypes.c_wchar_p()
        folder = ctypes.create_string_buffer(_DOWNLOADS.bytes_le, 16)
        failed = self._shell32.SHGetKnownFolderPath(folder, 0, None, ctypes.byref(found))
        try:
            return Path.home() / "Downloads" if failed or not found.value else Path(found.value)
        finally:
            self._ole32.CoTaskMemFree(found)

    def mark(self, file: Path) -> None:
        """"From the internet": Windows then asks before it runs a program or a macro in it."""
        with contextlib.suppress(OSError):     # a disk without such marks
            Path(f"{file}:Zone.Identifier").write_text("[ZoneTransfer]\r\nZoneId=3\r\n", "ascii")

    def show(self, file: Path) -> None:
        # Its own way of quoting: a list of arguments would put the quotes in the wrong place.
        subprocess.Popen(f'explorer.exe /select,"{file}"')

    def open(self, link: str) -> None:
        """In the browser of the user's choice. The caller has made sure that it is a web address."""
        os.startfile(link)                     # type: ignore[attr-defined,unused-ignore]

    def copy(self, text: str) -> None:
        """Raises OSError when another program does not let go of the clipboard."""
        raw = text.encode("utf-16-le", "replace") + b"\0\0"
        memory = self._kernel32.GlobalAlloc(_MOVEABLE, len(raw))
        ctypes.memmove(self._kernel32.GlobalLock(memory), raw, len(raw))
        self._kernel32.GlobalUnlock(memory)
        for _ in range(_TRIES):
            if self._user32.OpenClipboard(None):
                break
            time.sleep(_PAUSE_S)
        else:
            self._kernel32.GlobalFree(memory)
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            self._user32.EmptyClipboard()
            # What Windows has taken is its own from then on.
            if not self._user32.SetClipboardData(_UNICODE_TEXT, memory):
                self._kernel32.GlobalFree(memory)
        finally:
            self._user32.CloseClipboard()
