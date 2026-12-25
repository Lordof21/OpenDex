"""A ring around the pointer for half a second when a phone takes it up again after a while: on a big
screen, or on two, nobody knows where it was left. Clicks go through it.

Lives on the thread of tray.py, whose window also counts its frames. When Windows refuses anything
here the ring stays away until the process is new; the pointer moves all the same.
"""
from __future__ import annotations

import ctypes
import logging
import time
from ctypes import wintypes
from typing import Any

log = logging.getLogger(__name__)

SHOWN_S = 0.5
FRAME_MS = 15
SIZE, WIDTH = 96, 6
OPACITY = 200                           # of 255

_NAME = "OpenDeXHalo"
# Above everything, seen through, never in front, not in the taskbar, deaf to the mouse.
_STYLE = 0x0008 | 0x0008_0000 | 0x0800_0000 | 0x0080 | 0x0020
_POPUP = 0x8000_0000
_ALPHA = 0x0002
_FULL_SCREEN = (2, 3, 4)                # QUNS_BUSY, a game, a presentation


class _Blend(ctypes.Structure):
    _fields_ = [
        ("op", ctypes.c_ubyte), ("flags", ctypes.c_ubyte), ("opacity", ctypes.c_ubyte),
        ("format", ctypes.c_ubyte),
    ]


class _BitmapHeader(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("width", wintypes.LONG), ("height", wintypes.LONG),
        ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("compression", wintypes.DWORD),
        ("image", wintypes.DWORD), ("x", wintypes.LONG), ("y", wintypes.LONG),
        ("used", wintypes.DWORD), ("important", wintypes.DWORD),
    ]


def ring(size: int = SIZE, width: int = WIDTH) -> bytes:
    """A white ring with a dark rim, so that it shows on any ground: BGRA, already multiplied by its
    opacity, as a layered window wants it."""
    from PIL import Image, ImageDraw    # 100 ms, and only who has been away for a while needs it

    fine = 4
    big = Image.new("RGBA", (size * fine, size * fine))
    draw = ImageDraw.Draw(big)
    for shade, inset in ((0, 0), (255, fine * 2)):
        box = (inset, inset, big.width - 1 - inset, big.height - 1 - inset)
        draw.ellipse(box, outline=(shade, shade, shade, 255), width=width * fine - inset)
    # `RGBa` is the multiplied one; `BGRA` alone would leave a grey seam.
    return big.convert("RGBa").reduce(fine).tobytes("raw", "BGRa")


class Halo:
    def __init__(self, user32: Any, shell32: Any, instance: int) -> None:
        self._user32 = user32
        self._shell32 = shell32
        self._instance = instance
        self._gdi32: Any = ctypes.WinDLL("gdi32", use_last_error=True)
        self._declare()
        self._window: int | None = None
        self._picture: int | None = None        # a device context that holds it
        self._until = 0.0
        self._is_broken = False

    def _declare(self) -> None:
        user32, gdi32 = self._user32, self._gdi32
        window, dc = wintypes.HWND, wintypes.HDC
        point, size = ctypes.POINTER(wintypes.POINT), ctypes.POINTER(wintypes.SIZE)
        for function, result, arguments in (
            (user32.UpdateLayeredWindow, wintypes.BOOL,
             (window, dc, point, size, dc, point, wintypes.COLORREF, ctypes.POINTER(_Blend),
              wintypes.DWORD)),
            (user32.ShowWindow, wintypes.BOOL, (window, ctypes.c_int)),
            (user32.GetCursorPos, wintypes.BOOL, (point,)),
            (self._shell32.SHQueryUserNotificationState, ctypes.c_long,
             (ctypes.POINTER(ctypes.c_int),)),
            (gdi32.CreateCompatibleDC, dc, (dc,)),
            (gdi32.CreateDIBSection, wintypes.HBITMAP,
             (dc, ctypes.POINTER(_BitmapHeader), wintypes.UINT, ctypes.POINTER(ctypes.c_void_p),
              wintypes.HANDLE, wintypes.DWORD)),
            (gdi32.SelectObject, wintypes.HGDIOBJ, (dc, wintypes.HGDIOBJ)),
        ):
            function.restype, function.argtypes = result, arguments

    def show(self) -> bool:
        """Whether `frame` wants to be called from now on."""
        if self._is_broken or self._is_full_screen():
            return False
        if self._window is None and not self._make():
            self._is_broken = True
            log.warning("no ring around the pointer: %d", ctypes.get_last_error())
            return False
        self._until = time.monotonic() + SHOWN_S
        without_activating = 4
        self.frame()
        self._user32.ShowWindow(self._window, without_activating)
        return True

    def frame(self) -> bool:
        """Follows the pointer and fades. False when it is over."""
        left = self._until - time.monotonic()
        if left <= 0:
            self._user32.ShowWindow(self._window, 0)
            return False
        at, size, start = wintypes.POINT(), wintypes.SIZE(SIZE, SIZE), wintypes.POINT(0, 0)
        self._user32.GetCursorPos(ctypes.byref(at))
        at.x, at.y = at.x - SIZE // 2, at.y - SIZE // 2
        by_its_own = 1
        blend = _Blend(0, 0, int(OPACITY * min(1.0, 2 * left / SHOWN_S)), by_its_own)
        self._user32.UpdateLayeredWindow(
            self._window, None, ctypes.byref(at), ctypes.byref(size), self._picture,
            ctypes.byref(start), 0, ctypes.byref(blend), _ALPHA,
        )
        return True

    def _is_full_screen(self) -> bool:
        state = ctypes.c_int()
        failed = self._shell32.SHQueryUserNotificationState(ctypes.byref(state))
        return not failed and state.value in _FULL_SCREEN

    def _make(self) -> bool:
        self._picture = self._gdi32.CreateCompatibleDC(None)
        upside_up = -SIZE
        header = _BitmapHeader(
            size=ctypes.sizeof(_BitmapHeader), width=SIZE, height=upside_up, planes=1, bits=32)
        pixels = ctypes.c_void_p()
        bitmap = self._gdi32.CreateDIBSection(
            self._picture, ctypes.byref(header), 0, ctypes.byref(pixels), None, 0)
        if not bitmap or not pixels.value:
            return False
        picture = ring()
        ctypes.memmove(pixels.value, picture, len(picture))
        self._gdi32.SelectObject(self._picture, bitmap)
        # Windows' own class for a plain window will do: nothing is ever painted by a message.
        self._window = self._user32.CreateWindowExW(
            _STYLE, "Static", _NAME, _POPUP, 0, 0, SIZE, SIZE, None, None, self._instance, None)
        return bool(self._window)
