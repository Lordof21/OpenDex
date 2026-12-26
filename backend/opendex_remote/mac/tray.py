"""The sign in the menu bar that a phone is connected, the notices, and what the Mac tells its
programs: sleep and the end of the session. All of it belongs to the main thread."""
from __future__ import annotations

import asyncio
import logging
import os
import threading
from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, Any

from ..system import INPUT
from ..tray import SLEEP_S, Item, Shown, Texts, menu, news, tip
from . import access

if TYPE_CHECKING:
    from ..app import Remote

log = logging.getLogger(__name__)

_LATER, _NOW = 2, 1                              # NSTerminateLater, NSTerminateNow
_ACCESSORY = 1                                   # no icon in the Dock, no menu of its own
_SQUARE = -2.0                                   # NSSquareStatusItemLength
_ALERT = 4                                       # UNAuthorizationOptionAlert

_tray: MacTray | None = None


def beside_the_menu_bar(work: Callable[[], int]) -> int:
    """Runs `work` on a thread of its own, and AppKit here until it is over."""
    from AppKit import NSApplication

    def go() -> None:
        code = 1
        try:
            code = work()
        except BaseException:
            log.exception("the process ends")
        finally:
            logging.shutdown()
            os._exit(code)                       # AppKit's loop has no other end

    app = NSApplication.sharedApplication()
    app.setActivationPolicy_(_ACCESSORY)
    listener = _listener()
    app.setDelegate_(listener)
    threading.Thread(target=go, name="loop").start()
    app.run()
    return 0


def _listener() -> Any:
    """Hears what AppKit has to say. Its class exists only once there is an AppKit."""
    from AppKit import NSWorkspace
    from Foundation import NSObject

    class Listener(NSObject):  # type: ignore[misc]
        def pressed_(self, item: Any) -> None:
            if _tray is not None:
                _tray.pressed(int(item.tag()))

        def sleeps_(self, _notice: Any) -> None:
            if _tray is not None:
                _tray.sleeps()

        def wakes_(self, _notice: Any) -> None:
            if _tray is not None:
                _tray.wakes()

        def applicationShouldTerminate_(self, _app: Any) -> int:
            return _LATER if _tray is not None and _tray.ends() else _NOW

    listener = Listener.alloc().init()
    center = NSWorkspace.sharedWorkspace().notificationCenter()
    for name, method in (("NSWorkspaceWillSleepNotification", "sleeps:"),
                         ("NSWorkspaceDidWakeNotification", "wakes:")):
        center.addObserver_selector_name_object_(listener, method, name, None)
    return listener


def _soon(work: Callable[..., None], *arguments: Any) -> None:
    from PyObjCTools.AppHelper import callAfter

    callAfter(work, *arguments)


class MacTray:
    def __init__(self) -> None:
        self._texts = Texts()
        self._phones: tuple[Shown, ...] = ()
        self._items: list[Item] = []
        self._icon: Any = None                   # NSStatusItem, while a phone is here
        self._remote: Remote
        self._loop: asyncio.AbstractEventLoop | None = None

    # --- from the event loop ---

    def start(self, remote: Remote) -> None:
        global _tray
        self._remote, self._loop = remote, asyncio.get_running_loop()
        _tray = self

    def show(self, phones: Sequence[Shown]) -> None:
        if tuple(phones) != self._phones:
            self._phones = tuple(phones)
            _soon(self._draw)
            if phones:
                _soon(access.ask, INPUT)         # now somebody sees why it is needed

    def notify(self, files: Sequence[str]) -> None:
        _soon(_say, news(files, self._texts))

    def halo(self) -> None:
        """A Mac's own pointer grows when it is shaken."""

    def stop(self) -> None:
        self._phones = ()
        _soon(self._draw)

    # --- the main thread ---

    def _draw(self) -> None:
        from AppKit import NSImage, NSMenu, NSMenuItem, NSStatusBar

        bar = NSStatusBar.systemStatusBar()
        if not self._phones:
            if self._icon is not None:
                bar.removeStatusItem_(self._icon)
                self._icon = None
            return
        if self._icon is None:
            self._icon = bar.statusItemWithLength_(_SQUARE)
        words = tip(self._phones, self._texts)
        button = self._icon.button()
        button.setImage_(NSImage.imageWithSystemSymbolName_accessibilityDescription_("iphone", words))
        button.setToolTip_(words)
        self._items = menu(self._phones, self._texts)
        choices = NSMenu.alloc().init()
        choices.setAutoenablesItems_(False)
        for number, item in enumerate(self._items):
            entry = NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(
                item.text, "pressed:" if item.act else None, "")
            entry.setTag_(number)
            entry.setEnabled_(item.act is not None)
            choices.addItem_(entry)              # without a target it goes to the app's delegate
        self._icon.setMenu_(choices)

    def pressed(self, number: int) -> None:
        if self._loop is not None and number < len(self._items):
            item = self._items[number]
            asyncio.run_coroutine_threadsafe(
                self._remote.choose(item.act, item.phone), self._loop)

    def sleeps(self) -> None:
        """macOS waits for this to return, but not for long."""
        if self._loop is None:
            return
        try:
            asyncio.run_coroutine_threadsafe(self._remote.fall_asleep(), self._loop).result(SLEEP_S)
        except TimeoutError:
            log.warning("asleep before the phones were told")

    def wakes(self) -> None:
        if self._loop is not None:
            self._loop.call_soon_threadsafe(self._remote.wake_up)

    def ends(self) -> bool:
        """The session ends, or a newer copy wants our place."""
        if self._loop is None:
            return False
        self._loop.call_soon_threadsafe(self._remote.over.set)
        return True


def _say(words: str) -> None:
    from Foundation import NSBundle

    if not NSBundle.mainBundle().bundleIdentifier():
        return                                   # a development copy: macOS would end the process
    from UserNotifications import (
        UNMutableNotificationContent, UNNotificationRequest, UNUserNotificationCenter,
    )

    center = UNUserNotificationCenter.currentNotificationCenter()

    def answered(is_allowed: bool, _error: Any) -> None:
        if not is_allowed:
            return
        content = UNMutableNotificationContent.alloc().init()
        content.setTitle_("OpenDeX")
        content.setBody_(words)
        center.addNotificationRequest_withCompletionHandler_(
            UNNotificationRequest.requestWithIdentifier_content_trigger_("news", content, None), None)

    center.requestAuthorizationWithOptions_completionHandler_(_ALERT, answered)
