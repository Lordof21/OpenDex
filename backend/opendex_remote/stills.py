"""Pictures that stand still: of a window, of the screen, and the icon of a program. Windows draws
them once into memory. Nothing is captured, so no window gets a yellow border and no encoder runs.
"""
from __future__ import annotations

import ctypes
from collections.abc import Iterator
from contextlib import contextmanager
from ctypes import wintypes
from io import BytesIO
from typing import Any

from PIL import Image

from .protocol import IMAGE_LIMIT, Rect

ICON = 96
QUALITY = 75

_FULL_CONTENT = 2                      # PW_RENDERFULLCONTENT: also what the graphics card has drawn
_SOURCE_COPY, _HALFTONE = 0x00CC_0020, 4
_NEAREST_MONITOR = 2
_GET_ICON, _ABORT_IF_HUNG, _PATIENCE_MS = 0x007F, 0x0002, 50
_BIG, _SMALL2, _CLASS_ICON = 1, 2, -14
_DRAW_MASK, _DRAW_IMAGE = 0x0001, 0x0002


class _BitmapInfo(ctypes.Structure):
    """BITMAPINFOHEADER"""

    _fields_ = [
        ("size", wintypes.DWORD), ("width", wintypes.LONG), ("height", wintypes.LONG),
        ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("compression", wintypes.DWORD),
        ("bytes", wintypes.DWORD), ("dpi_x", wintypes.LONG), ("dpi_y", wintypes.LONG),
        ("used", wintypes.DWORD), ("important", wintypes.DWORD),
    ]


class _MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("whole", wintypes.RECT), ("work", wintypes.RECT),
        ("flags", wintypes.DWORD),
    ]


def _declared() -> tuple[Any, Any, Any]:
    user32, gdi32 = ctypes.WinDLL("user32"), ctypes.WinDLL("gdi32")
    shell32 = ctypes.WinDLL("shell32")
    window, canvas, thing = wintypes.HWND, wintypes.HDC, wintypes.HGDIOBJ
    number = ctypes.c_int
    for function, result, arguments in (
        (user32.GetDC, canvas, (window,)),
        (user32.ReleaseDC, number, (window, canvas)),
        (user32.PrintWindow, wintypes.BOOL, (window, canvas, wintypes.UINT)),
        (user32.IsHungAppWindow, wintypes.BOOL, (window,)),
        (user32.GetWindowRect, wintypes.BOOL, (window, ctypes.POINTER(wintypes.RECT))),
        (user32.GetCursorPos, wintypes.BOOL, (ctypes.POINTER(wintypes.POINT),)),
        (user32.MonitorFromPoint, wintypes.HMONITOR, (wintypes.POINT, wintypes.DWORD)),
        (user32.GetMonitorInfoW, wintypes.BOOL,
         (wintypes.HMONITOR, ctypes.POINTER(_MonitorInfo))),
        (user32.SendMessageTimeoutW, ctypes.c_ssize_t,
         (window, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM, wintypes.UINT, wintypes.UINT,
          ctypes.POINTER(ctypes.c_size_t))),
        (user32.GetClassLongPtrW, ctypes.c_size_t, (window, number)),
        (user32.DrawIconEx, wintypes.BOOL,
         (canvas, number, number, wintypes.HICON, number, number, wintypes.UINT,
          wintypes.HBRUSH, wintypes.UINT)),
        (user32.DestroyIcon, wintypes.BOOL, (wintypes.HICON,)),
        (shell32.ExtractIconExW, wintypes.UINT,
         (wintypes.LPCWSTR, number, ctypes.POINTER(wintypes.HICON),
          ctypes.POINTER(wintypes.HICON), wintypes.UINT)),
        (gdi32.CreateCompatibleDC, canvas, (canvas,)),
        (gdi32.CreateDIBSection, thing,
         (canvas, ctypes.POINTER(_BitmapInfo), wintypes.UINT, ctypes.POINTER(ctypes.c_void_p),
          wintypes.HANDLE, wintypes.DWORD)),
        (gdi32.SelectObject, thing, (canvas, thing)),
        (gdi32.DeleteObject, wintypes.BOOL, (thing,)),
        (gdi32.DeleteDC, wintypes.BOOL, (canvas,)),
        (gdi32.SetStretchBltMode, number, (canvas, number)),
        (gdi32.StretchBlt, wintypes.BOOL,
         (canvas, number, number, number, number, canvas, number, number, number, number,
          wintypes.DWORD)),
        (gdi32.GdiFlush, wintypes.BOOL, ()),
    ):
        function.restype, function.argtypes = result, arguments
    return user32, gdi32, shell32


_user32, _gdi32, _shell32 = _declared()


class _Sheet:
    """A picture in memory that Windows can draw on, 32 bits a pixel, the first row on top."""

    def __init__(self, width: int, height: int) -> None:
        self.width, self.height = width, height
        self.canvas = _gdi32.CreateCompatibleDC(None)
        info = _BitmapInfo(ctypes.sizeof(_BitmapInfo), width, -height, 1, 32)
        self._pixels = ctypes.c_void_p()
        self._bitmap = _gdi32.CreateDIBSection(
            self.canvas, ctypes.byref(info), 0, ctypes.byref(self._pixels), None, 0)
        self._before = _gdi32.SelectObject(self.canvas, self._bitmap)

    def read(self) -> bytes:
        _gdi32.GdiFlush()
        return ctypes.string_at(self._pixels, self.width * self.height * 4)

    def close(self) -> None:
        _gdi32.SelectObject(self.canvas, self._before)
        _gdi32.DeleteObject(self._bitmap)
        _gdi32.DeleteDC(self.canvas)


@contextmanager
def _sheet(width: int, height: int) -> Iterator[_Sheet]:
    sheet = _Sheet(max(1, width), max(1, height))
    try:
        yield sheet
    finally:
        sheet.close()


def of_window(handle: int, seen: Rect, width: int) -> bytes | None:
    """`seen`: the window without its invisible border, which Windows draws as well."""
    outer = wintypes.RECT()
    if _user32.IsHungAppWindow(handle) or not _user32.GetWindowRect(handle, ctypes.byref(outer)):
        return None
    with _sheet(outer.right - outer.left, outer.bottom - outer.top) as whole:
        if not _user32.PrintWindow(handle, whole.canvas, _FULL_CONTENT):
            return None
        return _small(whole.canvas, seen, (outer.left, outer.top), width)


def of_screen(width: int) -> bytes | None:
    """The monitor with the pointer: the one that the phone would get."""
    at, info = wintypes.POINT(), _MonitorInfo(ctypes.sizeof(_MonitorInfo))
    _user32.GetCursorPos(ctypes.byref(at))
    _user32.GetMonitorInfoW(_user32.MonitorFromPoint(at, _NEAREST_MONITOR), ctypes.byref(info))
    whole = info.whole
    screen = _user32.GetDC(None)
    try:
        return _small(screen, (whole.left, whole.top, whole.right, whole.bottom), (0, 0), width)
    finally:
        _user32.ReleaseDC(None, screen)


def _small(canvas: int, part: Rect, origin: tuple[int, int], width: int) -> bytes | None:
    from_width, from_height = part[2] - part[0], part[3] - part[1]
    if from_width <= 0 or from_height <= 0:
        return None
    height = min(2 * width, max(1, round(from_height * width / from_width)))
    with _sheet(width, height) as small:
        _gdi32.SetStretchBltMode(small.canvas, _HALFTONE)
        drawn = _gdi32.StretchBlt(
            small.canvas, 0, 0, width, height, canvas, part[0] - origin[0], part[1] - origin[1],
            from_width, from_height, _SOURCE_COPY)
        if not drawn:                  # the lock screen has the desktop
            return None
        picture = Image.frombuffer("RGB", (width, height), small.read(), "raw", "BGRX", 0, 1)
    return _packed(picture, "JPEG", quality=QUALITY)


def of_icon(handle: int, path: str) -> bytes | None:
    """The window's own, else the program's."""
    if icon := _icon_of(handle):
        return _drawn(icon)
    large = wintypes.HICON()
    if not path or _shell32.ExtractIconExW(path, 0, ctypes.byref(large), None, 1) != 1:
        return None
    try:
        return _drawn(large.value or 0)
    finally:
        _user32.DestroyIcon(large)


def _icon_of(handle: int) -> int:
    for kind in (_BIG, _SMALL2):
        icon = ctypes.c_size_t()
        if _user32.SendMessageTimeoutW(handle, _GET_ICON, kind, 0, _ABORT_IF_HUNG, _PATIENCE_MS,
                                       ctypes.byref(icon)) and icon.value:
            return icon.value
    return int(_user32.GetClassLongPtrW(handle, _CLASS_ICON))


def _drawn(icon: int) -> bytes | None:
    with _sheet(ICON, ICON) as image, _sheet(ICON, ICON) as mask:
        _user32.DrawIconEx(image.canvas, 0, 0, icon, ICON, ICON, 0, None, _DRAW_IMAGE)
        _user32.DrawIconEx(mask.canvas, 0, 0, icon, ICON, ICON, 0, None, _DRAW_MASK)
        size = (ICON, ICON)
        picture = Image.frombuffer("RGBA", size, image.read(), "raw", "BGRA", 0, 1).copy()
        if picture.getchannel("A").getextrema()[1] == 0:
            # From the time before icons had soft edges: a second picture says what is left out.
            around = Image.frombuffer("RGB", size, mask.read(), "raw", "BGRX", 0, 1).convert("L")
            picture.putalpha(around.point(lambda shade: 255 - shade))
    return _packed(picture, "PNG")


def _packed(picture: Image.Image, form: str, **options: Any) -> bytes | None:
    packed = BytesIO()
    picture.save(packed, form, **options)
    data = packed.getvalue()
    return data if len(data) < IMAGE_LIMIT - 100 else None
