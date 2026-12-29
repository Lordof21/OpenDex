"""The windows of a Mac (`Shell`), and one that takes the phone's shape for a while (`Places`)."""
from __future__ import annotations

import os
from typing import Any

from .. import posix
from ..mobile_view import DOWN, Around, Before
from ..programs import OPENDEX
from ..protocol import Problem, Rect
from ..system import SCREEN
from ..windows import APP, MOST, TITLE, Glance, Window
from . import access, ax, seen
from .seen import Seen

LEAST = 80                                       # points: what is smaller is no window to anybody


class MacShell:
    def all(self) -> list[Window]:
        access.ask(SCREEN)                       # without it no window has a name or a picture
        return [
            Window(one.number, one.pid, (one.title or one.owner)[:TITLE], one.owner[:APP],
                   seen.file_of(one.pid), False, not one.is_open, True)
            for one in seen.on_screen(is_fresh=True) if is_window(one)
        ][:MOST]

    def glance(self, window: Window) -> Glance | None:
        above: list[Seen] = []
        for one in seen.on_screen(is_fresh=True):
            if one.number == window.handle:
                return Glance(one.rect, False, any(_covers(other, one) for other in above))
            above.append(one)
        there = seen.one(window.handle)
        return Glance(there.rect, True, False) if there else None

    def slide_show(self, window: Window) -> Window | None:
        return None                              # Keynote's and Impress's are not told apart here yet

    def still(self, window: Window | None, width: int) -> bytes | None:
        from . import screen

        return screen.still(window.handle if window else 0, width)

    def icon(self, window: Window) -> bytes | None:
        from io import BytesIO

        from AppKit import NSBitmapImageRep, NSRunningApplication
        from PIL import Image

        from ..pictures import ICON, packed

        program = NSRunningApplication.runningApplicationWithProcessIdentifier_(window.pid)
        picture = program and program.icon()
        if not picture:
            return None
        png = 4                                  # NSBitmapImageFileTypePNG
        bitmap = NSBitmapImageRep.imageRepWithData_(picture.TIFFRepresentation())
        data = bitmap and bitmap.representationUsingType_properties_(png, None)
        if not data:
            return None
        with Image.open(BytesIO(bytes(data))) as image:
            image.thumbnail((ICON, ICON))
            return packed(image, "PNG")

    def close(self, window: Window) -> None:
        there = seen.one(window.handle)
        element = there and ax.window(there.pid, there.rect)
        button = element and ax.get(element, "AXCloseButton")
        if button:
            ax.do(button, "AXPress")


def is_window(one: Seen) -> bool:
    left, top, right, bottom = one.rect
    if one.layer != 0 or right - left < LEAST or bottom - top < LEAST or one.pid == os.getpid():
        return False
    # OpenDeX's desktop, not one of its apps.
    return not (seen.file_of(one.pid) == OPENDEX and one.title in ("", "OpenDeX"))


def _covers(other: Seen, one: Seen) -> bool:
    """A menu or a list of the same program: a capture of the window alone would not have it."""
    return other.pid == one.pid and other.layer > 0 and (
        min(other.rect[2], one.rect[2]) - max(other.rect[0], one.rect[0]) > 1
        and min(other.rect[3], one.rect[3]) - max(other.rect[1], one.rect[1]) > 1)


class MacPlaces:
    def __init__(self) -> None:
        self._elements: dict[int, Any] = {}      # of the one window that has the phone's shape

    def around(self, handle: int) -> Around:
        """AppKit counts from the bottom of the first screen, the window server from its top."""
        from AppKit import NSScreen

        there = seen.one(handle)
        screens = list(NSScreen.screens())
        if there is None or not screens:
            raise Problem("window_gone")
        height = screens[0].frame().size.height
        x, y = (there.rect[0] + there.rect[2]) / 2, (there.rect[1] + there.rect[3]) / 2
        rects = [_turned(screen.frame(), height) for screen in screens]
        at = next((index for index, (left, top, right, bottom) in enumerate(rects)
                   if left <= x < right and top <= y < bottom), 0)
        return Around(_turned(screens[at].visibleFrame(), height), 1.0)

    def seen(self, handle: int) -> Rect | None:
        there = seen.one(handle)
        if there is None:
            return None
        return there.rect if there.is_shown else DOWN

    def before(self, window: Window) -> Before:
        there = seen.one(window.handle)
        element = there and ax.window(there.pid, there.rect)
        if there is None or not element:
            raise Problem("window_gone")
        self._elements = {window.handle: element}
        return Before(window.handle, window.pid, 1, (0, 0), (0, 0), there.rect, there.rect)

    def bring(self, handle: int) -> None:
        from AppKit import NSRunningApplication

        there = seen.one(handle)
        if there is None:
            raise Problem("window_gone")
        element = self._element(there)
        if element:
            ax.put(element, "AXMinimized", False)
            ax.do(element, "AXRaise")
        program = NSRunningApplication.runningApplicationWithProcessIdentifier_(there.pid)
        if program:
            over_the_others = 2                  # NSApplicationActivateIgnoringOtherApps
            program.activateWithOptions_(over_the_others)

    def put(self, handle: int, to: Rect) -> None:
        there = seen.one(handle)
        element = there and self._element(there)
        if there and element:
            ax.move(element, to)
            posix.settle(lambda: self.seen(handle), there.rect)

    def back(self, before: Before, down: bool) -> None:
        if not down:
            self.put(before.handle, before.place)
        self._elements.clear()

    def is_there(self, handle: int, pid: int) -> bool:
        there = seen.one(handle)
        return there is not None and there.pid == pid

    def _element(self, there: Seen) -> Any:
        return self._elements.get(there.number) or ax.window(there.pid, there.rect)


def _turned(frame: Any, height: float) -> Rect:
    left, top = frame.origin.x, height - frame.origin.y - frame.size.height
    return round(left), round(top), round(left + frame.size.width), round(top + frame.size.height)
