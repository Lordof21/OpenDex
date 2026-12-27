"""The sign in the panel that a phone is connected (StatusNotifierItem with a menu), and the notices.
A desktop without such a place, as GNOME is by itself, shows a notice with the same choices instead:
whoever sits here has to see it in any case."""
# Without `from __future__ import annotations`: dbus_fast reads the types of the methods below, which
# are D-Bus' own.
import asyncio
import logging
from collections.abc import Callable, Sequence
from typing import Any

from ..tray import SLEEP_S, Item, Shown, Texts, menu, news, tip
from .bus import SESSION, Bus, BusError, Login

log = logging.getLogger(__name__)

ICON = "phone"
_ITEM, _MENU = "/StatusNotifierItem", "/MenuBar"
_WATCHER = "org.kde.StatusNotifierWatcher"
_NOTICES, _NOTICES_AT = "org.freedesktop.Notifications", "/org/freedesktop/Notifications"
_STAYS, _USUAL_TIME = 0, -1


class LinuxTray:
    def __init__(self, bus: Bus, login: Login, arrived: Callable[[], None]) -> None:
        self._bus = bus
        self._login = login
        self._arrived = arrived                  # the first phone is here
        self._texts = Texts()
        self._phones: tuple[Shown, ...] = ()
        self.items: list[Item] = []
        self._remote: Any = None
        self._loop: asyncio.AbstractEventLoop
        self._sign: Any = None                   # the two objects on the bus
        self._notice = 0                         # number of the notice in place of the sign
        self._news = 0

    # --- from the event loop ---

    def start(self, remote: Any) -> None:
        self._remote, self._loop = remote, asyncio.get_running_loop()
        self._login.on_sleep, self._login.on_wake = self._sleeps, self._wakes
        self._bus.spawn(self._bus.listen(SESSION, _NOTICES, "ActionInvoked", self._chosen))

    def show(self, phones: Sequence[Shown]) -> None:
        if tuple(phones) == self._phones:
            return
        is_first = not self._phones
        self._phones = tuple(phones)
        self._bus.spawn(self._draw(self._phones))
        if is_first:
            self._arrived()

    def notify(self, files: Sequence[str]) -> None:
        self._bus.spawn(self._say_news(news(files, self._texts), bool(files)))

    def halo(self) -> None:
        """Wayland lets nobody draw on the whole screen, and GNOME shows the pointer by itself."""

    def stop(self) -> None:
        self._phones = ()
        try:
            asyncio.run_coroutine_threadsafe(self._draw(()), self._bus.loop).result(0.5)
        except (TimeoutError, OSError):
            log.info("the sign in the panel stays until we are gone")

    # --- the bus' thread ---

    async def _draw(self, phones: tuple[Shown, ...]) -> None:
        self.items = menu(phones, self._texts) if phones else []
        words = tip(phones, self._texts) if phones else ""
        if self._sign is None and phones:
            self._sign = _sign(self.press)
            line = await self._bus.line(SESSION)
            for path, part in zip((_ITEM, _MENU), self._sign, strict=True):
                line.export(path, part)
        if self._sign is not None:
            item, choices = self._sign
            item.show(words)
            choices.show(self.items)
        if phones and await self._is_seen():
            return
        if phones:
            choices_ = [word for number, one in enumerate(self.items) if one.act
                        for word in (f"menu-{number}", one.text)]
            self._notice = await self._say(words, choices_, self._notice, _STAYS)
        elif self._notice:
            notice, self._notice = self._notice, 0
            await self._bus.call(SESSION, _NOTICES, _NOTICES_AT, _NOTICES, "CloseNotification", "u", notice)

    async def _is_seen(self) -> bool:
        """Whether a panel takes the sign. Asked every time: it may have been started anew."""
        line = await self._bus.line(SESSION)
        try:
            await self._bus.call(SESSION, _WATCHER, "/StatusNotifierWatcher", _WATCHER,
                                 "RegisterStatusNotifierItem", "s", line.unique_name)
            return bool(await self._bus.get(SESSION, _WATCHER, "/StatusNotifierWatcher", _WATCHER,
                                            "IsStatusNotifierHostRegistered"))
        except BusError:
            return False

    async def _say(self, words: str, choices: list[str], instead_of: int, lasts: int) -> int:
        try:
            return int((await self._bus.call(
                SESSION, _NOTICES, _NOTICES_AT, _NOTICES, "Notify", "susssasa{sv}i", "OpenDeX",
                instead_of, ICON, "OpenDeX", words, choices, {}, lasts))[0])
        except BusError as error:
            log.info("%s", error)
            return 0

    async def _say_news(self, words: str, has_files: bool) -> None:
        self._news = await self._say(
            words, ["default", self._texts["remote_open"]] if has_files else [], 0, _USUAL_TIME)

    def _chosen(self, said: list[Any]) -> None:
        """Somebody has pressed a button of a notice, ours or another program's."""
        _path, number, choice = said[:3]
        if number and number == self._notice and choice.startswith("menu-"):
            self.press(int(choice.removeprefix("menu-")))
        elif number and number == self._news and choice == "default":
            self._ask("files", "")

    def press(self, number: int) -> None:
        if 0 <= number < len(self.items) and self.items[number].act:
            self._ask(self.items[number].act, self.items[number].phone)

    def _ask(self, act: Any, phone: str) -> None:
        asyncio.run_coroutine_threadsafe(self._remote.choose(act, phone), self._loop)

    async def _sleeps(self) -> None:
        told = asyncio.run_coroutine_threadsafe(self._remote.fall_asleep(), self._loop)
        try:
            await asyncio.wait_for(asyncio.wrap_future(told), SLEEP_S)
        except TimeoutError:
            log.warning("asleep before the phones were told")

    def _wakes(self) -> None:
        self._loop.call_soon_threadsafe(self._remote.wake_up)


def layout(items: Sequence[Item], variant: Callable[[str, Any], Any]) -> list[Any]:
    """The whole menu as com.canonical.dbusmenu has it: number, properties, and what lies below."""
    below = [
        variant("(ia{sv}av)", [number + 1, properties(item, variant), []])
        for number, item in enumerate(items)
    ]
    return [0, {"children-display": variant("s", "submenu")}, below]


def properties(item: Item, variant: Callable[[str, Any], Any]) -> dict[str, Any]:
    """An underscore would underline the letter after it."""
    return {"label": variant("s", item.text.replace("_", "__")),
            "enabled": variant("b", item.act is not None), "visible": variant("b", True)}


def _sign(press: Callable[[int], None]) -> tuple[Any, Any]:
    from dbus_fast import PropertyAccess, Variant
    from dbus_fast.service import ServiceInterface, dbus_property, method, signal

    read = PropertyAccess.READ

    class Sign(ServiceInterface):
        def __init__(self) -> None:
            super().__init__("org.kde.StatusNotifierItem")
            self.words = ""

        def show(self, words: str) -> None:
            self.words = words
            self.NewStatus()
            self.NewToolTip()

        @dbus_property(access=read)
        def Category(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "Communications"

        @dbus_property(access=read)
        def Id(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "opendex-remote"

        @dbus_property(access=read)
        def Title(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return self.words or "OpenDeX"

        @dbus_property(access=read)
        def Status(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "Active" if self.words else "Passive"

        @dbus_property(access=read)
        def IconName(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return ICON

        @dbus_property(access=read)
        def ToolTip(self) -> "(sa(iiay)ss)":  # type: ignore[valid-type]  # noqa: F722
            return [ICON, [], self.words, ""]

        @dbus_property(access=read)
        def ItemIsMenu(self) -> "b":  # type: ignore[name-defined]  # noqa: F821
            return True

        @dbus_property(access=read)
        def Menu(self) -> "o":  # type: ignore[name-defined]  # noqa: F821
            return _MENU

        @signal()
        def NewStatus(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "Active" if self.words else "Passive"

        @signal()
        def NewToolTip(self) -> None:
            return None

    class Choices(ServiceInterface):
        def __init__(self) -> None:
            super().__init__("com.canonical.dbusmenu")
            self.items: list[Item] = []
            self.revision = 1

        def show(self, items: list[Item]) -> None:
            self.items = items
            self.revision += 1
            self.LayoutUpdated()

        @dbus_property(access=read)
        def Version(self) -> "u":  # type: ignore[name-defined]  # noqa: F821
            return 3

        @dbus_property(access=read)
        def Status(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "normal"

        @dbus_property(access=read)
        def TextDirection(self) -> "s":  # type: ignore[name-defined]  # noqa: F821
            return "ltr"

        @dbus_property(access=read)
        def IconThemePath(self) -> "as":  # type: ignore[valid-type]  # noqa: F722
            return []

        @method()
        def GetLayout(self, parent: "i", depth: "i", names: "as") -> "u(ia{sv}av)":  # type: ignore  # noqa
            return [self.revision, layout(self.items, Variant)]

        @method()
        def GetGroupProperties(self, ids: "ai", names: "as") -> "a(ia{sv})":  # type: ignore  # noqa
            return [[number + 1, properties(item, Variant)] for number, item in enumerate(self.items)
                    if not ids or number + 1 in ids]

        @method()
        def Event(self, number: "i", kind: "s", data: "v", at: "u") -> None:  # type: ignore  # noqa
            if kind == "clicked":
                press(number - 1)

        @method()
        def AboutToShow(self, number: "i") -> "b":  # type: ignore[name-defined]  # noqa: F821
            return False

        @signal()
        def LayoutUpdated(self) -> "ui":  # type: ignore[name-defined]  # noqa: F821
            return [self.revision, 0]

    return Sign(), Choices()
