"""One line to the X server, and the questions that window managers answer on it (EWMH). Every
thread may ask; one question is over before the next one begins."""
from __future__ import annotations

import re
import threading
from collections.abc import Sequence
from typing import Any

from ..protocol import Rect
from ..win_input import Monitor

ANY = 0                                          # AnyPropertyType
_REDIRECT, _NOTIFY = 1 << 20, 1 << 19            # SubstructureRedirectMask, …NotifyMask
_VIEWABLE = 2
OF_A_PAGER = 2                                   # who asks: a program that acts for the user


class X11:
    def __init__(self) -> None:
        import Xlib.threaded  # noqa: F401  before anything else of it
        from Xlib import display, error

        self.gone = (error.XError, error.ConnectionClosedError)
        self.lock = threading.RLock()
        self.display = display.Display()
        self.display.set_error_handler(lambda *_: None)      # of what nobody waits for
        self.root = self.display.screen().root
        self._atoms: dict[str, int] = {}

    def window(self, number: int) -> Any:
        return self.display.create_resource_object("window", number)

    def atom(self, name: str) -> int:
        if name not in self._atoms:
            self._atoms[name] = self.display.intern_atom(name)
        return self._atoms[name]

    def prop(self, window: Any, name: str) -> Any:
        """Its value: numbers or bytes. None when it has none, or is gone."""
        with self.lock:
            try:
                found = window.get_full_property(self.atom(name), ANY)
            except self.gone:
                return None
        return found.value if found else None

    def text(self, window: Any, *names: str) -> str:
        for name in names:
            value = self.prop(window, name)
            if value:
                return value.decode("utf-8", "replace") if isinstance(value, bytes) else str(value)
        return ""

    def number(self, window: Any, name: str) -> int:
        value = self.prop(window, name)
        return int(value[0]) if value is not None and len(value) else 0

    def tell(self, window: Any, name: str, *data: int) -> None:
        """Asks the window manager for something."""
        from Xlib.protocol import event

        with self.lock:
            message = event.ClientMessage(
                window=window, client_type=self.atom(name), data=(32, words(data)))
            self.root.send_event(message, event_mask=_REDIRECT | _NOTIFY)
            self.display.flush()

    def rect(self, window: Any) -> Rect | None:
        """Without the frame around it, which belongs to the window manager."""
        with self.lock:
            try:
                size, at = window.get_geometry(), self.root.translate_coords(window, 0, 0)
            except self.gone:
                return None
        return at.x, at.y, at.x + size.width, at.y + size.height

    def cursor(self) -> tuple[int, int]:
        with self.lock:
            at = self.root.query_pointer()
        return at.root_x, at.root_y

    def under_cursor(self) -> int:
        """The program's window below the pointer, 0 without one."""
        with self.lock:
            window = self.root.query_pointer().child
            for _ in range(8):                   # a frame, and the window in it
                if not window:
                    return 0
                if self.prop(window, "WM_STATE") is not None:
                    return int(window.id)
                try:
                    window = window.query_pointer().child
                except self.gone:
                    return 0
        return 0

    def scale(self) -> float:
        """What the desktop has written down for programs that ask in the old way."""
        found = re.search(r"Xft\.dpi:\s*([\d.]+)", self.text(self.root, "RESOURCE_MANAGER"))
        return max(1.0, float(found.group(1)) / 96) if found else 1.0

    def monitors(self) -> list[Monitor]:
        scale = self.scale()
        with self.lock:
            found = self.root.xrandr_get_monitors().monitors
        return [Monitor(one.x, one.y, one.x + one.width_in_pixels, one.y + one.height_in_pixels, scale)
                for one in found]

    def popups(self) -> list[tuple[Any, Rect]]:
        """Menus, lists and tooltips: windows that no window manager knows, the highest first."""
        found = []
        with self.lock:
            for window in reversed(self.root.query_tree().children[-40:]):
                try:
                    about = window.get_attributes()
                    if about.override_redirect and about.map_state == _VIEWABLE:
                        rect = self.rect(window)
                        if rect:
                            found.append((window, rect))
                except self.gone:
                    continue
        return found

    def pixels(self, window: Any, part: Rect) -> bytes | None:
        """32 bits a pixel, blue first. `part` in the window's own pixels."""
        from Xlib import X

        with self.lock:
            try:
                image = window.get_image(part[0], part[1], part[2] - part[0], part[3] - part[1],
                                         X.ZPixmap, 0xFFFF_FFFF)
            except self.gone:
                return None
        data: bytes = image.data
        return data if len(data) == (part[2] - part[0]) * (part[3] - part[1]) * 4 else None


def words(data: Sequence[int]) -> list[int]:
    """The five that such a message has. A place left of the first screen is below zero, and X wants
    that in 32 bits."""
    return [one & 0xFFFF_FFFF for one in (*data, 0, 0, 0, 0, 0)[:5]]


def biggest_icon(numbers: Sequence[int], wanted: int) -> tuple[int, int, bytes] | None:
    """Of the pictures in _NET_WM_ICON (width, height, then that many pixels) the smallest one that is
    large enough, else the largest: its size, and its pixels with the blue first."""
    found, at = [], 0
    while at + 2 < len(numbers):
        width, height = int(numbers[at]), int(numbers[at + 1])
        if not 0 < width <= 1_024 or not 0 < height <= 1_024 or at + 2 + width * height > len(numbers):
            break
        found.append((width, height, at + 2))
        at += 2 + width * height
    if not found:
        return None
    enough = [one for one in found if one[0] >= wanted]
    width, height, start = min(enough) if enough else max(found)
    pixels = numbers[start:start + width * height]
    return width, height, b"".join((int(one) & 0xFFFF_FFFF).to_bytes(4, "little") for one in pixels)
