"""This PC's clipboard: text and pictures, and whether the owner asked that it not be monitored (password managers
mark their content so). Every call opens and closes the clipboard itself. Off Windows the desktop shell is asked (shell_pc.py)."""
from __future__ import annotations

import ctypes
import io
import sys
import time
from ctypes import wintypes
from dataclasses import dataclass

from . import shell_pc

_WINDOWS = sys.platform == "win32"
CF_UNICODETEXT = 13
CF_DIB = 8
GMEM_MOVEABLE = 0x0002
HWND_MESSAGE = -3
#: Formats a program adds to keep its content away from clipboard monitors and history.
_PRIVATE_FORMATS = ("ExcludeClipboardContentFromMonitorProcessing", "Clipboard Viewer Ignore")


@dataclass
class Content:
    kind: str                       # "text" | "image" | "none"
    data: bytes = b""               # UTF-8 text, or a PNG
    private: bool = False


def _api():
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    user32.RegisterClipboardFormatW.argtypes = [wintypes.LPCWSTR]
    user32.GetClipboardSequenceNumber.restype = wintypes.DWORD
    user32.CreateWindowExW.argtypes = [
        wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.DestroyWindow.argtypes = [wintypes.HWND]
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalSize.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalSize.restype = ctypes.c_size_t
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    return user32, kernel32


class _Open:
    """The clipboard, held open (another program may hold it for a moment: retried). `owner` for writing: Windows refuses
    data from a process that emptied the clipboard without owning a window."""

    def __init__(self, user32, *, owner: bool = False) -> None:
        self.user32, self.owner, self.window = user32, owner, None

    def __enter__(self):
        if self.owner:
            self.window = self.user32.CreateWindowExW(0, "STATIC", None, 0, 0, 0, 0, 0, wintypes.HWND(HWND_MESSAGE), None, None, None)
        for _ in range(20):
            if self.user32.OpenClipboard(self.window):
                return self
            time.sleep(0.01)
        self.__exit__()
        raise OSError("the clipboard is in use")

    def __exit__(self, *_exc) -> None:
        self.user32.CloseClipboard()
        if self.window:
            self.user32.DestroyWindow(self.window)
            self.window = None


def sequence() -> int:
    """Changes whenever anything is put on the clipboard; reading it opens nothing."""
    if not _WINDOWS:
        return shell_pc.sequence()
    return int(_api()[0].GetClipboardSequenceNumber())


def _bytes_of(user32, kernel32, fmt: int) -> bytes | None:
    handle = user32.GetClipboardData(fmt)
    if not handle:
        return None
    pointer = kernel32.GlobalLock(handle)
    if not pointer:
        return None
    try:
        return ctypes.string_at(pointer, kernel32.GlobalSize(handle))
    finally:
        kernel32.GlobalUnlock(handle)


def _picture_from_dib(dib: bytes) -> bytes:
    """A device-independent bitmap (the clipboard's picture format) as PNG."""
    from PIL import BmpImagePlugin

    image = BmpImagePlugin.DibImageFile(io.BytesIO(dib))
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def read() -> Content:
    if not _WINDOWS:
        return shell_pc.read()
    user32, kernel32 = _api()
    with _Open(user32):
        private = any(user32.IsClipboardFormatAvailable(user32.RegisterClipboardFormatW(n)) for n in _PRIVATE_FORMATS)
        history = user32.RegisterClipboardFormatW("CanIncludeInClipboardHistory")
        if user32.IsClipboardFormatAvailable(history):
            flag = _bytes_of(user32, kernel32, history)
            private = private or (flag is not None and not any(flag[:4]))
        if user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
            raw = _bytes_of(user32, kernel32, CF_UNICODETEXT) or b""
            text = raw.decode("utf-16-le", errors="replace").split("\x00", 1)[0]
            return Content("text", text.encode("utf-8"), private) if text else Content("none")
        png_format = user32.RegisterClipboardFormatW("PNG")
        if user32.IsClipboardFormatAvailable(png_format):
            data = _bytes_of(user32, kernel32, png_format)
            if data:
                return Content("image", data, private)
        dib = _bytes_of(user32, kernel32, CF_DIB) if user32.IsClipboardFormatAvailable(CF_DIB) else None
    if dib:
        return Content("image", _picture_from_dib(dib), private)
    return Content("none")


def _put(user32, kernel32, fmt: int, data: bytes) -> None:
    handle = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
    if not handle:
        raise MemoryError("clipboard")
    pointer = kernel32.GlobalLock(handle)
    if not pointer:
        kernel32.GlobalFree(handle)
        raise OSError(ctypes.get_last_error(), "GlobalLock")
    ctypes.memmove(pointer, data, len(data))
    kernel32.GlobalUnlock(handle)
    if not user32.SetClipboardData(fmt, handle):
        kernel32.GlobalFree(handle)                      # on success the system owns it
        raise OSError(ctypes.get_last_error(), "SetClipboardData")


def write_text(text: str) -> None:
    if not _WINDOWS:
        return shell_pc.write_text(text)
    user32, kernel32 = _api()
    with _Open(user32, owner=True):
        user32.EmptyClipboard()
        _put(user32, kernel32, CF_UNICODETEXT, text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-16-le") + b"\x00\x00")


def write_image(png: bytes) -> None:
    if not _WINDOWS:
        return shell_pc.write_image(png)
    from PIL import Image

    bitmap = io.BytesIO()
    Image.open(io.BytesIO(png)).convert("RGB").save(bitmap, "BMP")
    user32, kernel32 = _api()
    with _Open(user32, owner=True):
        user32.EmptyClipboard()
        _put(user32, kernel32, CF_DIB, bitmap.getvalue()[14:])                    # without the file header
        _put(user32, kernel32, user32.RegisterClipboardFormatW("PNG"), png)      # keeps transparency where it is read
