"""Which browser has which watcher: start / stop / hand over, and what a resizing window asks of its watcher."""
from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any



if TYPE_CHECKING:
    from ...device.adb import Adb
from .common import (
    log,
    _active_watchers,
    _closing_watchers,
)
from .tab_ops import (
    capture_browser_scroll_state,
    refresh_browser_layout_inplace,
)
from .watcher import BrowserTabAutoAttachWatcher


def start_browser_auto_attach_watcher(
    adb: "Adb",
    serial: str,
    socket_name: str,
    window_id: str,
    phone_dpr: float | None = None,
    mode: str = "mobile",
    place: str = "phone",
    resume: dict[str, Any] | None = None,
) -> BrowserTabAutoAttachWatcher:
    """Spawns or replaces the tab watcher of a browser (``window_id``: its key — the callers pass the package: the browser
    stays on the phone after its window is closed, and so does the watcher). ``mode``: "mobile" | "desktop" — the identity (site) its
    tabs get. ``place``: "phone" (the phone's own display: always mobile) | "window" (a window, whose size decides the mode, see
    ``window_place``). ``resume``: the front tab's state read before the density change (``capture_browser_scroll_state``), for a
    browser that reloads its pages by itself when it changes."""
    stop_browser_auto_attach_watcher(window_id)
    previous = _closing_watchers.pop(window_id, None)
    watcher = BrowserTabAutoAttachWatcher(adb, serial, socket_name, window_id, phone_dpr, mode, place, resume,
                                          after=previous if previous is not None and not previous.done() else None)
    _active_watchers[window_id] = watcher
    watcher.start()
    return watcher


def stop_browser_auto_attach_watcher(window_id: str) -> None:
    """Cancels and cleans up the CDP auto-attach watcher for a window session."""
    watcher = _active_watchers.pop(window_id, None)
    if watcher:
        watcher.stop()
        if watcher._task is not None and not watcher._task.done():
            _closing_watchers[window_id] = watcher._task        # the next watcher of this browser waits for it


def get_browser_auto_attach_watcher(window_id: str) -> BrowserTabAutoAttachWatcher | None:
    return _active_watchers.get(window_id)


async def land_window_watcher_on_phone(package: str, phone_dpr: float, timeout_s: float = 6.0) -> bool:
    """A browser WINDOW closed and the browser was parked on the phone: its tabs leave the window's identity for the phone's
    (the phone watcher reloads, in place, a tab the window loaded as a desktop page — position kept). Without it the window
    watcher stood on, with the window's overrides on tabs that now live on the phone; when the link then dropped (the user's
    "disconnect" follows a close at once) the overrides vanished with a desktop-sized page still on the phone screen. Returns
    True when the phone watcher settled. Never raises."""
    watcher = _active_watchers.get(package)
    if watcher is None or watcher.place != "window":
        return False
    try:
        landed = start_browser_auto_attach_watcher(
            watcher._adb, watcher._serial, watcher._socket_name, package, phone_dpr, "mobile", "phone",
        )
        if not await landed.wait_ready(3.0):
            return False
        return await asyncio.wait_for(landed.wait_settled(timeout_s), timeout_s + 1.0)
    except Exception as exc:  # noqa: BLE001 — a nicety on top of a close, never a reason to fail it
        log.debug("[CDP_WATCHER] telefona iniş tamamlanamadı: %s", exc)
        return False


async def release_all_browser_watchers(timeout_s: float = 1.5) -> None:
    """The session ends (the user's "disconnect"): every watcher is stopped and given a moment to detach cleanly BEFORE the adb link
    goes, so the tabs keep the phone's own look instead of losing their overrides to a dead link — and nothing is left trying to
    reconnect for a session nobody asked to keep."""
    keys = list(_active_watchers)
    for key in keys:
        stop_browser_auto_attach_watcher(key)
    pending = [t for k in keys if (t := _closing_watchers.get(k)) is not None and not t.done()]
    if pending:
        await asyncio.wait(pending, timeout=timeout_s)


_TABLET_MIN_DP = 600       # a window at least this wide (in dp) gets the desktop site — the width the page lays out in, as CSS media queries see it
_TABLET_FROM_DP = 640      # a window that is on the mobile site goes to the desktop site from here ...
_PHONE_BELOW_DP = 560      # ... and goes back below here: no flapping while the user drags a window across 600 dp


def window_place(width: int | None, height: int | None, dpi: int | None, current: str | None = None) -> tuple[str, float | None]:
    """The identity a browser WINDOW of this size needs, and its real scale (``dpi`` / 160): the site follows the window's WIDTH in dp — a
    narrow window (however tall) gets the mobile site, a window as wide as a tablet or DeX one the desktop site. (Chrome decides per DISPLAY by its
    smallest side, because a display's orientation must not flip the site; a resizable window has no such thing, and what a page lays out in
    is its width: a 1920 x 300 strip is a desktop page, a 400 x 1500 column is a phone one.) ``current``: the mode the window's tabs are in
    now (hysteresis). Unknown size or density: the desktop site and no scale (the way windows always were)."""
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 for v in (width, height, dpi)):
        return "desktop", None
    dpr = dpi / 160
    width_dp = width / dpr
    if current == "mobile":
        mode = "desktop" if width_dp >= _TABLET_FROM_DP else "mobile"
    elif current == "desktop":
        mode = "mobile" if width_dp < _PHONE_BELOW_DP else "desktop"
    else:
        mode = "desktop" if width_dp >= _TABLET_MIN_DP else "mobile"
    return mode, dpr


def start_window_watcher(adb: "Adb", serial: str, socket_name: str, package: str,
                         width: int | None, height: int | None, dpi: int | None,
                         resume: dict[str, Any] | None = None) -> BrowserTabAutoAttachWatcher:
    """The tab watcher of a browser WINDOW: the identity and scale its size needs (``window_place``)."""
    mode, dpr = window_place(width, height, dpi)
    return start_browser_auto_attach_watcher(adb, serial, socket_name, package, dpr, mode, place="window", resume=resume)


def update_window_place(package: str, width: int | None, height: int | None, dpi: int | None,
                        resume: dict[str, Any] | None = None) -> None:
    """A browser window changed size or density. Same size class: its tabs just follow the new scale. A different class (a phone-sized window
    grew into a tablet one, or the other way): the watcher starts again in the other mode — it reads the tabs while the old identity is still
    on them, so the ones that are now the wrong site are reloaded (their video and scroll put back). ``resume``: what the tab in front showed
    just before the resize (``capture_window_place``) — the place a reload goes back to, and what its sizes are compared with. Never raises."""
    watcher = _active_watchers.get(package)
    if watcher is None or watcher.place != "window" or not width or not height or not dpi:
        return
    try:
        mode, dpr = window_place(width, height, dpi, watcher.mode)
        if mode == watcher.mode:
            watcher.set_scale(dpr)
            watcher.moved(resume)
            return
        log.info("📐 [CDP_WATCHER: PENCERE SINIFI] %s penceresi %dx%d @ %d dpi: %s siteye geçiyor", package, width, height, dpi,
                 "mobil" if mode == "mobile" else "masaüstü")
        start_browser_auto_attach_watcher(watcher._adb, watcher._serial, watcher._socket_name, package, dpr, mode, place="window",
                                          resume=resume)
    except Exception as exc:  # noqa: BLE001 — a nicety, never a reason to fail a resize
        log.debug("[CDP_WATCHER] pencere yeri güncellenemedi: %s", exc)


# A window that changes SIZE is a move for the page in it, the same as a handoff: its width changes, everything above the reader changes
# height, and nothing put the reader back (measured on the phone, 2026-11-10: page 30 of a chapter, half way down — after the window went
# from 1440 to 448 px the screen showed page 24). So a resize gets what a move gets: the place is read before, put back after.
_PLACE_CAPTURE_TIMEOUT_S = 1.2      # the resize does not wait longer than this for the page to say where it is


def has_window_place(package: str) -> bool:
    """Is this package a browser that stands in a window right now (its tab watcher is the window's)?"""
    watcher = _active_watchers.get(package)
    return watcher is not None and watcher.place == "window"


async def capture_window_place(package: str, width: int | None = None, height: int | None = None,
                               dpi: int | None = None) -> dict[str, Any] | None:
    """Where the tab in front of a browser WINDOW is, read just before the window changes size. None: not a browser window, or the page did
    not answer in time (the resize goes on without it). ``width`` / ``height`` / ``dpi``: the size it is going to — when that is the other
    size class, the page also starts the baseline of the site measurement (see ``capture_browser_scroll_state``). Never raises."""
    watcher = _active_watchers.get(package)
    if watcher is None or watcher.place != "window":
        return None
    mode = window_place(width, height, dpi, watcher.mode)[0] if width and height and dpi else watcher.mode
    try:
        return await asyncio.wait_for(
            capture_browser_scroll_state(watcher._adb, watcher._serial, watcher._socket_name,
                                         baseline_for=(mode == "mobile") if mode != watcher.mode else None),
            _PLACE_CAPTURE_TIMEOUT_S,
        )
    except Exception as exc:  # noqa: BLE001 — includes the timeout: a resize is never held up by a page
        log.debug("[CDP_WATCHER] boyut değişimi öncesi yer okunamadı: %s", exc)
        return None


async def settle_window_place(package: str, saved: dict[str, Any] | None) -> None:
    """After the resize: the page is told about its new viewport and put back where ``saved`` says (the same in-place nudge a handoff ends
    with). When the watcher started again for the window's new class, its own work on the tab in front (a reload as the other site) comes
    first. Runs in the background — the resize itself does not wait for a page. Never raises."""
    watcher = _active_watchers.get(package)
    if watcher is None or watcher.place != "window" or not isinstance(saved, dict):
        return
    try:
        if await watcher.wait_ready(2.0):
            await watcher.wait_settled(4.0)
        if watcher.reloaded_front:
            return                       # reloaded as the other site: its own restore puts it back, a nudge would be a second writer
        await refresh_browser_layout_inplace(watcher._adb, watcher._serial, watcher._socket_name, saved_scroll=saved, moved=False)
    except Exception as exc:  # noqa: BLE001 — a nicety, never a reason to fail a resize
        log.debug("[CDP_WATCHER] boyut değişimi sonrası yer geri konamadı: %s", exc)
