"""What is on a Mac's desktop at this moment, with the same methods as `Desk`."""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor

from ..cursor import PointerNow
from ..desk import CARET_S, Caret, went_into
from ..programs import OPENDEX
from . import ax, seen

_WRITTEN_IN = frozenset(("AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"))


class MacDesk:
    def __init__(self) -> None:
        self._questions = ThreadPoolExecutor(1, "caret")

    def lock(self) -> str:
        return "locked"                          # nothing else keeps us out here

    def front_is_higher(self) -> bool:
        return False

    def front(self) -> str:
        """The program of the window in front, in lower case."""
        window = next((one for one in seen.on_screen() if one.layer == 0), None)
        return seen.file_of(window.pid) if window else ""

    def over_opendex(self) -> bool:
        from Quartz import CGEventCreate, CGEventGetLocation

        at = CGEventGetLocation(CGEventCreate(None))
        window = next((
            one for one in seen.on_screen()
            if one.layer == 0 and one.rect[0] <= at.x < one.rect[2] and one.rect[1] <= at.y < one.rect[3]
        ), None)
        return window is not None and seen.file_of(window.pid) == OPENDEX

    def looks_around(self) -> bool:
        """A game in an OpenDeX window has caught the pointer."""
        from Quartz import CGCursorIsVisible

        return not CGCursorIsVisible() and self.front() == OPENDEX

    def pointer(self) -> PointerNow | None:
        from Quartz import CGCursorIsVisible, CGEventCreate, CGEventGetLocation

        at, arrow = CGEventGetLocation(CGEventCreate(None)), 0
        return PointerNow(int(at.x), int(at.y), arrow, bool(CGCursorIsVisible()))

    def scrolls_naturally(self) -> bool:
        from CoreFoundation import CFPreferencesCopyAppValue, kCFPreferencesAnyApplication

        chosen = CFPreferencesCopyAppValue(
            "com.apple.swipescrolldirection", kCFPreferencesAnyApplication)
        return True if chosen is None else bool(chosen)

    async def caret(self, at: tuple[int, int] | None = None) -> Caret | None:
        """None when the program in front does not say it in time."""
        loop = asyncio.get_running_loop()
        try:
            async with asyncio.timeout(CARET_S):
                return await loop.run_in_executor(self._questions, _look_for_caret, at)
        except TimeoutError:
            return None


def _look_for_caret(at: tuple[int, int] | None) -> Caret | None:
    element = ax.focused()
    if element is None:
        return None
    is_password = ax.get(element, "AXSubrole") == "AXSecureTextField"
    takes_text = is_password or ax.get(element, "AXRole") in _WRITTEN_IN
    return Caret(takes_text and went_into(at, ax.place(element)), is_password)
