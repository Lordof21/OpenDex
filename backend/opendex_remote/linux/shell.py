"""The windows of an X11 desktop (`Shell`), and one that takes the phone's shape for a while
(`Places`). A window is told by the part that its program draws, without the frame around it."""
from __future__ import annotations

import os
from typing import Any

from .. import posix
from ..mobile_view import DOWN, Around, Before
from ..programs import OPENDEX, look
from ..protocol import Problem, Rect
from ..windows import APP, MOST, TITLE, Glance, Window
from .desk import LinuxDesk
from .x11 import OF_A_PAGER, X11, biggest_icon

_USUAL, _MAXIMIZED = 1, 3                        # `show` in Before
_REMOVE, _ADD = 0, 1
_STATIC, _ALL_FOUR = 10, 0xF00                   # the gravity, and that place and size are meant
_UNSEEN_TYPES = ("DOCK", "DESKTOP", "TOOLBAR", "MENU", "SPLASH", "NOTIFICATION")
_WIDE, _HIGH = "_NET_WM_STATE_MAXIMIZED_HORZ", "_NET_WM_STATE_MAXIMIZED_VERT"


def _overlaps(one: Rect, other: Rect) -> bool:
    return min(one[2], other[2]) - max(one[0], other[0]) > 1 and (
        min(one[3], other[3]) - max(one[1], other[1]) > 1)


class X11Shell:
    def __init__(self, x11: X11, desk: LinuxDesk) -> None:
        self._x = x11
        self._desk = desk
        self._unseen = {x11.atom(f"_NET_WM_WINDOW_TYPE_{name}") for name in _UNSEEN_TYPES}

    def all(self) -> list[Window]:
        x = self._x
        numbers = x.prop(x.root, "_NET_CLIENT_LIST_STACKING")
        if numbers is None:
            numbers = x.prop(x.root, "_NET_CLIENT_LIST") or ()
        found = (self._look_at(int(number)) for number in reversed(numbers))
        return [window for window in found if window is not None][:MOST]

    def _look_at(self, number: int) -> Window | None:
        x, window = self._x, self._x.window(number)
        title = x.text(window, "_NET_WM_NAME", "WM_NAME")
        states = set(x.prop(window, "_NET_WM_STATE") or ())
        kinds = set(x.prop(window, "_NET_WM_WINDOW_TYPE") or ())
        pid = x.number(window, "_NET_WM_PID")
        if not title or kinds & self._unseen or pid == os.getpid() or (
            x.atom("_NET_WM_STATE_SKIP_TASKBAR") in states
        ):
            return None
        file = self._desk.file_of(number)
        if file == OPENDEX and title == "OpenDeX":           # its desktop, not one of its apps
            return None
        program = look(pid) if pid else None
        return Window(number, pid, title[:TITLE], (program.name if program else title)[:APP], file,
                      x.atom("_NET_WM_STATE_HIDDEN") in states, False, True)

    def glance(self, window: Window) -> Glance | None:
        x, there = self._x, self._x.window(window.handle)
        rect = x.rect(there)
        if rect is None:
            return None
        states = x.prop(there, "_NET_WM_STATE") or ()
        covers = any(
            _overlaps(place, rect) and window.pid == x.number(popup, "_NET_WM_PID")
            for popup, place in x.popups())
        return Glance(rect, x.atom("_NET_WM_STATE_HIDDEN") in states, covers)

    def slide_show(self, window: Window) -> Window | None:
        return None                              # Keynote's and Impress's are not told apart here yet

    def still(self, window: Window | None, width: int) -> bytes | None:
        from ..pictures import of_pixels

        x = self._x
        if window is None:
            at = x.cursor()
            here = next((one for one in x.monitors() if one.left <= at[0] < one.right
                         and one.top <= at[1] < one.bottom), None)
            if here is None:
                return None
            source, part = x.root, (here.left, here.top, here.right, here.bottom)
        else:
            source, rect = x.window(window.handle), x.rect(x.window(window.handle))
            if window.is_minimized or rect is None:
                return None
            part = (0, 0, rect[2] - rect[0], rect[3] - rect[1])
        size = part[2] - part[0], part[3] - part[1]
        pixels = x.pixels(source, part)
        return of_pixels(size, pixels, size[0] * 4, width) if pixels else None

    def icon(self, window: Window) -> bytes | None:
        from PIL import Image

        from ..pictures import ICON, packed

        found = biggest_icon(self._x.prop(self._x.window(window.handle), "_NET_WM_ICON") or (), ICON)
        if found is None:
            return None
        width, height, pixels = found
        picture = Image.frombuffer("RGBA", (width, height), pixels, "raw", "BGRA", 0, 1).copy()
        picture.thumbnail((ICON, ICON))
        return packed(picture, "PNG")

    def close(self, window: Window) -> None:
        now = 0
        self._x.tell(self._x.window(window.handle), "_NET_CLOSE_WINDOW", now, OF_A_PAGER)


class X11Places:
    def __init__(self, x11: X11) -> None:
        self._x = x11

    def around(self, handle: int) -> Around:
        """The desktop tells one area for all monitors together: what is left of it on this one."""
        x, rect = self._x, self._x.rect(self._x.window(handle))
        monitors = x.monitors()
        if rect is None or not monitors:
            raise Problem("window_gone")
        at = (rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2
        here = next((one for one in monitors if one.left <= at[0] < one.right
                     and one.top <= at[1] < one.bottom), monitors[0])
        area = x.prop(x.root, "_NET_WORKAREA")
        work: Rect = (here.left, here.top, here.right, here.bottom)
        if area is not None and len(area) >= 4:
            left, top, width, height = (int(one) for one in area[:4])
            whole = (left, top, left + width, top + height)
            if _overlaps(work, whole):
                work = (max(work[0], whole[0]), max(work[1], whole[1]),
                        min(work[2], whole[2]), min(work[3], whole[3]))
        return Around(work, here.scale)

    def seen(self, handle: int) -> Rect | None:
        window = self._x.window(handle)
        rect = self._x.rect(window)
        if rect is None:
            return None
        hidden = self._x.atom("_NET_WM_STATE_HIDDEN")
        return DOWN if hidden in (self._x.prop(window, "_NET_WM_STATE") or ()) else rect

    def before(self, window: Window) -> Before:
        there = self._x.window(window.handle)
        rect = self._x.rect(there)
        if rect is None:
            raise Problem("window_gone")
        states = self._x.prop(there, "_NET_WM_STATE") or ()
        is_maximized = {self._x.atom(_WIDE), self._x.atom(_HIGH)} <= set(states)
        return Before(window.handle, window.pid, _MAXIMIZED if is_maximized else _USUAL,
                      (0, 0), (0, 0), rect, rect)

    def bring(self, handle: int) -> None:
        now, nobody = 0, 0
        self._x.tell(self._x.window(handle), "_NET_ACTIVE_WINDOW", OF_A_PAGER, now, nobody)

    def put(self, handle: int, to: Rect) -> None:
        window = self._x.window(handle)
        before = self._x.rect(window)
        self._maximize(window, _REMOVE)
        self._x.tell(window, "_NET_MOVERESIZE_WINDOW", _STATIC | _ALL_FOUR | OF_A_PAGER << 12,
                     to[0], to[1], to[2] - to[0], to[3] - to[1])
        posix.settle(lambda: self._x.rect(window), before)

    def back(self, before: Before, down: bool) -> None:
        if down:
            return
        self.put(before.handle, before.place)
        if before.show == _MAXIMIZED:
            self._maximize(self._x.window(before.handle), _ADD)

    def is_there(self, handle: int, pid: int) -> bool:
        return self._x.number(self._x.window(handle), "_NET_WM_PID") == pid

    def _maximize(self, window: Any, act: int) -> None:
        self._x.tell(window, "_NET_WM_STATE", act, self._x.atom(_WIDE), self._x.atom(_HIGH), OF_A_PAGER)
