"""The list of windows as one phone has it: what is told again, and which pictures go with it."""
from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from .windows import MOST, Window, context_of, is_protected

if TYPE_CHECKING:
    from .devret import Devret
    from .line_tcp import Channel
    from .store import Phone
    from .windows import Windows

LOOK_S = 0.5                           # between two looks while the phone shows the list
SCREEN = "screen"


class WindowList:
    def __init__(self, windows: Windows, devret: Devret, phone: Phone, channel: Channel) -> None:
        self._windows = windows
        self._devret = devret
        self._phone = phone                    # itself: which phone it is may come later
        self._channel = channel
        self._telling = asyncio.Lock()
        self._told: list[Window] | None = None
        self._apps: dict[str, str] = {}        # our number of a window → OpenDeX's
        self._icons: set[str] = set()          # that the phone has

    async def show(self, width: int) -> None:
        """The whole list, then a picture of each window, from the front to the back: `width` pixels
        wide, or with 0 none. The icon comes too, once."""
        async with self._telling:
            windows = await self._windows.look()
            await self._tell(windows)
        for window in (None, *windows):
            picture = await self._windows.still(window, width) if width else None
            if picture is not None:
                self._channel.picture(f"win:{window.id if window else SCREEN}", picture, "jpeg")
            if window is not None and window.id not in self._icons:
                self._icons.add(window.id)
                icon = await self._windows.icon(window)
                if icon is not None:
                    self._channel.picture(f"icon:{window.id}", icon)

    async def follow(self, may: Callable[[], bool]) -> None:
        """While the phone shows the list: again whenever a window comes, goes or gets another name.
        Without pictures, they are taken when the user asks."""
        while True:
            await asyncio.sleep(LOOK_S)
            if self._told is None or not may():
                continue
            async with self._telling:
                windows = await self._windows.look()
                # The order alone changes with every click at the PC, and cards must not jump about.
                if set(windows) != set(self._told):
                    await self._tell(windows)

    def context(self, window: Window) -> str:
        """Which buttons help with it."""
        return "opendex" if window.id in self._apps else context_of(window)

    def app(self, number: str) -> str:
        """What OpenDeX calls the window, for `devret.move`."""
        return self._apps.get(number, number)

    async def _tell(self, windows: list[Window]) -> None:
        self._told = windows
        self._icons &= {window.id for window in windows}
        self._apps = await self._opendex_apps(windows)
        self._channel.tell("windows", items=[
            _item(SCREEN, "", "", "other"),
            *(
                _item(window.id, window.title, window.app, self.context(window),
                      min=window.is_minimized, protected=is_protected(window),
                      resizable=window.is_resizable)
                for window in windows[:MOST]
            ),
        ])

    async def _opendex_apps(self, windows: list[Window]) -> dict[str, str]:
        """OpenDeX gives its windows the names of their apps. Of two with the same name nobody could
        say which one the phone means, so neither counts."""
        ours = [window for window in windows if window.is_opendex]
        if not ours:
            return {}
        apps = await self._devret.names(self._phone.android_id)
        titles = [window.title for window in ours]
        return {window.id: apps[window.title] for window in ours
                if window.title in apps and titles.count(window.title) == 1}


def _item(number: str, title: str, app: str, context: str, **more: bool) -> dict[str, Any]:
    return {"id": number, "title": title, "app": app, "context": context,
            "min": False, "protected": False, "resizable": False, **more}
