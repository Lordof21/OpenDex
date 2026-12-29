"""For what a system does not offer: parts that are there, and do nothing."""
from __future__ import annotations

from .feel import Tell
from .mobile_view import Around, Before
from .protocol import Problem, Rect
from .windows import Glance, Window


class QuietSense:
    def start(self, tell: Tell) -> None:
        pass

    def hold(self, down: bool) -> None:
        pass

    def stop(self) -> None:
        pass


class NoShell:
    """Wayland shows nobody the windows of other programs."""

    def all(self) -> list[Window]:
        return []

    def glance(self, window: Window) -> Glance | None:
        return None

    def slide_show(self, window: Window) -> Window | None:
        return None

    def still(self, window: Window | None, width: int) -> bytes | None:
        return None

    def icon(self, window: Window) -> bytes | None:
        return None

    def close(self, window: Window) -> None:
        pass


class NoPlaces:
    def around(self, handle: int) -> Around:
        raise Problem("window_gone")

    def seen(self, handle: int) -> Rect | None:
        return None

    def before(self, window: Window) -> Before:
        raise Problem("window_gone")

    def bring(self, handle: int) -> None:
        pass

    def put(self, handle: int, to: Rect) -> None:
        pass

    def back(self, before: Before, down: bool) -> None:
        pass

    def is_there(self, handle: int, pid: int) -> bool:
        return False
