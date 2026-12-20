"""Web links between the phone and this PC: "open this page on the PC" and "open this link on the phone".

Phone → PC. The app of a window says what page it shows when the system assistant asks (`daemon.assist_content`, Binder, no UI
touched — playback_continuity.py uses the same answer to put a player back on its page). Measured on the phone (2026-12-19):
Brave and Samsung Internet answer the page address (Brave also a content provider for the page text); YouTube answers the watch
address and the second; Reddit and YouTube Music answer nothing. So the answer is never assumed: an app that says no page gets no
button — except for a browser: one whose DevTools socket really is its own (web_inspector, never a list of names) is asked for the tab
in front, read only (cdp_refresh.active_page_url), when it named no page to the assistant. The address is read only when somebody asks (a menu opened, a click) and kept for a few seconds — an idle window costs the
phone nothing.

PC → phone. A `https` address goes to the phone as an ordinary VIEW intent. The app that handles it is asked of Android
(`cmd package query-activities`, best match first: YouTube for a watch address, the browser for the rest), never taken from a list
of names, and it is named in the command (`-p`): without it Android shows its "open with" chooser — on a virtual display, on a screen
nobody looks at.

Safety: only `https`; no user name or password in the address; at most 2048 characters; the address is rebuilt (host in ASCII,
everything else percent-encoded) and must then match a pattern with nothing a shell could read as syntax — it goes into a command
line inside single quotes. Logs say the site, never the page (privacy.host_only).
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable
from urllib.parse import urlsplit

from ..privacy import host_only
from ..web_address import MAX_URL_CHARS, URL_RE as _URL_RE, clean_https_url, site_of
from .cdp_refresh import active_page_url
from .mirror_packages import is_internal_package
from .playback_continuity import _PACKAGE_RE, _at_second, _is_playing, _session_of, _structured
from .web_inspector import inspect_app_runtime

log = logging.getLogger(__name__)

CACHE_S = 5.0                 # a page is asked about at most this often (a menu opened twice, the Hub and the taskbar at once)
VIEW_TIMEOUT_S = 8.0
WINDOW_WAIT_S = 10.0          # a window being opened for the link: how long to wait until it has a display to receive it
WINDOW_POLL_S = 0.25
DEVTOOLS_TIMEOUT_S = 3.5      # the browser behind a DevTools socket is asked for its page this long at most
# Packages that are Android's own "open with" chooser, never a place to open a link.
_CHOOSERS = frozenset({"android", "com.android.intentresolver"})
_ERROR_IN_OUTPUT = re.compile(r"^Error|unable to resolve|Exception|does not exist", re.MULTILINE)
_ISO_DURATION = re.compile(
    r"P(?:(?P<d>\d+)D)?(?:T(?:(?P<h>\d+(?:\.\d+)?)H)?(?:(?P<m>\d+(?:\.\d+)?)M)?(?:(?P<s>\d+(?:\.\d+)?)S)?)?")


# ------------------------------------------------------------------ the address


def iso_duration_ms(value: Any) -> int | None:
    """`PT6M39.7S` (what YouTube reports as the second it is at) in milliseconds; None for anything else."""
    if not isinstance(value, str):
        return None
    found = _ISO_DURATION.fullmatch(value.strip())
    if found is None or not any(found.groupdict().values()):
        return None
    days, hours, minutes, seconds = (float(found.group(name) or 0) for name in ("d", "h", "m", "s"))
    return int(round(((days * 24 + hours) * 60 + minutes) * 60_000 + seconds * 1000))


# ------------------------------------------------------------------ phone → PC


@dataclass(frozen=True)
class PageLink:
    url: str                       # ready to open (YouTube: at the second the player is at)
    host: str                      # `youtube.com`
    position_ms: int | None        # where a player is in what it shows (None: not a player, or it did not say)
    video: bool                    # the app describes a video (a player): the phone may be playing it as well
    source: str = "assist"         # who said so: the app to the system assistant, or the browser's own DevTools list


@dataclass(frozen=True)
class PageLookup:
    link: PageLink | None
    reason: str | None = None      # why there is no link: no_daemon | no_task | no_page | not_https


def page_link_from_assist(reply: dict[str, Any] | None) -> PageLookup:
    """What an `assist_content` reply says about the page: a link, or the reason there is none."""
    if not isinstance(reply, dict) or not reply.get("ok"):
        return PageLookup(None, "no_page")
    raw = reply.get("web_uri")
    if not isinstance(raw, str) or not raw.strip():
        return PageLookup(None, "no_page")
    url = clean_https_url(raw)
    if url is None:
        return PageLookup(None, "not_https")
    player = _structured(reply)
    position = iso_duration_ms(player.get("@videoTimeStamp"))
    video = "@videoId" in player or position is not None
    if position:
        stamped = _at_second(url, position)
        url = stamped if _URL_RE.fullmatch(stamped) and len(stamped) <= MAX_URL_CHARS else url
    return PageLookup(PageLink(url=url, host=site_of(url), position_ms=position, video=video))


async def devtools_page_url(adb: Any, serial: str | None, package: str) -> str | None:
    """The address of the tab in front of `package`, when the package is a browser (a DevTools socket that really belongs to it —
    asked of the phone, never read from a list of names: Chrome, Edge, Brave, Opera, Vivaldi, Samsung Internet, a WebView app that
    exposes its page). None: not a browser, or no http(s) tab answered. Read only; never raises."""
    if not serial or not package or is_internal_package(package):
        return None
    try:
        profile = await inspect_app_runtime(adb, serial, package)
        if not profile.is_browser_cdp or not profile.cdp_socket:
            return None
        return await active_page_url(adb, serial, profile.cdp_socket)
    except Exception as exc:  # noqa: BLE001
        log.debug("🔗 [PageLink] DevTools sekmesi okunamadı (%s): %s", package, type(exc).__name__)
        return None


class PageLinkReader:
    """Asks the phone's app which page it shows. One answer per (app, display) is kept for `CACHE_S`; two asks at the same moment
    share one question. Nothing here runs on a timer."""

    def __init__(
        self,
        daemon_getter: Callable[[], Any],
        *,
        devtools_url: Callable[[str], Awaitable[str | None]] | None = None,
        clock: Callable[[], float] = time.monotonic,
        ttl_s: float = CACHE_S,
    ) -> None:
        self._daemon_getter = daemon_getter
        # What a browser says its foreground tab is (devtools_page_url) — asked only when the app named no page to the assistant.
        self._devtools_url = devtools_url
        self._clock = clock
        self._ttl = ttl_s
        self._kept: dict[tuple[str, str], tuple[float, PageLookup]] = {}
        self._asking: dict[tuple[str, str], asyncio.Future] = {}

    async def read(self, package: str, display_id: str, *, fresh: bool = False) -> PageLookup:
        """`fresh`: the answer of this moment, not a kept one — a click that needs the second a player is at NOW."""
        key = (package, str(display_id))
        kept = self._kept.get(key)
        if not fresh and kept is not None and self._clock() - kept[0] < self._ttl:
            return kept[1]
        task = self._asking.get(key)
        if task is None:
            task = asyncio.ensure_future(self._ask(key))
            self._asking[key] = task
            task.add_done_callback(lambda _t, k=key: self._asking.pop(k, None))
        return await asyncio.shield(task)

    def forget(self) -> None:
        self._kept.clear()

    async def _ask(self, key: tuple[str, str]) -> PageLookup:
        package, display = key
        lookup = await self._lookup(package, display)
        if lookup.reason != "no_daemon":     # a missing daemon is a moment, not an answer
            self._kept[key] = (self._clock(), lookup)
        return lookup

    async def _lookup(self, package: str, display: str) -> PageLookup:
        daemon = self._daemon_getter()
        if daemon is None or not getattr(daemon, "is_connected", False) or not daemon.supports("assist_content"):
            return PageLookup(None, "no_daemon")
        if not _PACKAGE_RE.fullmatch(package or ""):
            return PageLookup(None, "no_task")
        try:
            found = await daemon.find_task(package, display if display.isdigit() else None)
            task_id = found.get("task_id") if isinstance(found, dict) and found.get("found") else None
            if not isinstance(task_id, int) or task_id <= 0:
                return PageLookup(None, "no_task")
            reply = await daemon.assist_content(task_id)
        except Exception as exc:  # noqa: BLE001 — a convenience: never an error for the caller
            log.info("🔗 [PageLink] %s sayfası okunamadı: %s", package, type(exc).__name__)
            return PageLookup(None, "no_page")
        lookup = page_link_from_assist(reply)
        if lookup.link is None and lookup.reason == "no_page":
            lookup = await self._from_devtools(package) or lookup
        log.info("🔗 [PageLink] %s: %s", package, host_only(lookup.link.url) if lookup.link else lookup.reason)
        return lookup

    async def _from_devtools(self, package: str) -> PageLookup | None:
        """A browser that does not tell the assistant its page still has a DevTools list. None: not a browser, or no tab answered."""
        if self._devtools_url is None:
            return None
        try:
            raw = await asyncio.wait_for(self._devtools_url(package), DEVTOOLS_TIMEOUT_S)
        except Exception as exc:  # noqa: BLE001 — a fallback: never an error for the caller
            log.info("🔗 [PageLink] %s tarayıcı sekmesi okunamadı: %s", package, type(exc).__name__)
            return None
        if not isinstance(raw, str) or not raw.strip():
            return None
        url = clean_https_url(raw)
        if url is None:
            return PageLookup(None, "not_https")
        return PageLookup(PageLink(url=url, host=site_of(url), position_ms=None, video=False, source="devtools"))

    async def pause_if_playing(self, package: str) -> bool:
        """The phone's player of `package` is paused when it is playing (a page opened on the PC must not go on sounding on the phone).
        True: it was playing and a pause was sent."""
        daemon = self._daemon_getter()
        if daemon is None or not getattr(daemon, "is_connected", False) or not _PACKAGE_RE.fullmatch(package or ""):
            return False
        try:
            snapshot = await daemon.refresh_media()
        except Exception as exc:  # noqa: BLE001
            log.info("🔗 [PageLink] medya durumu okunamadı: %s", type(exc).__name__)
            return False
        if not _is_playing(_session_of(snapshot, package)):
            return False
        return bool(await daemon.send_media_action("pause", package))


# ------------------------------------------------------------------ PC → phone


@dataclass(frozen=True)
class OpenOutcome:
    ok: bool
    code: str                      # opened | no_viewer | not_accepted
    package: str | None = None


def viewer_from_query(output: str) -> str | None:
    """The package at the top of `cmd package query-activities --brief` (best match first), unless it is Android's own chooser."""
    for line in output.splitlines():
        found = re.fullmatch(r"\s*([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)/\S+\s*", line)
        if found and found.group(1) not in _CHOOSERS:
            return found.group(1)
    return None


async def viewer_for(adb: Any, serial: str, url: str) -> str | None:
    """The app that should show `url` on the phone — asked of Android, so a YouTube address finds YouTube and any other the browser."""
    clean = clean_https_url(url)
    if clean is None:
        return None
    command = f"cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '{clean}'"
    with contextlib.suppress(Exception):
        return viewer_from_query(await adb.shell(command, serial=serial, timeout_s=6.0))
    return None


async def open_url(adb: Any, serial: str, url: str, *, display_id: str, package: str | None) -> OpenOutcome:
    """A VIEW intent for `url` on `display_id` (0: the phone's own screen; a window's number: that window), into `package` when it is given."""
    clean = clean_https_url(url)
    if clean is None or not str(display_id).isdigit() or (package is not None and not _PACKAGE_RE.fullmatch(package)):
        return OpenOutcome(False, "not_accepted", package)
    # `clean` matched _URL_RE (nothing the shell reads as syntax), the display is a number, the package matched _PACKAGE_RE.
    command = f"am start --display {int(display_id)} -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '{clean}'"
    if package:
        command += f" -p {package}"
    try:
        output = await adb.shell(command, serial=serial, timeout_s=VIEW_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001
        log.info("🔗 [PageLink] bağlantı açılamadı (%s): %s", host_only(clean), type(exc).__name__)
        return OpenOutcome(False, "not_accepted", package)
    if _ERROR_IN_OUTPUT.search(output or ""):
        log.info("🔗 [PageLink] telefon bağlantıyı kabul etmedi (%s)", host_only(clean))
        return OpenOutcome(False, "not_accepted", package)
    log.info("🔗 [PageLink] %s telefonda açıldı (display %s, %s)", host_only(clean), display_id, package or "uygulama seçimi Android'de")
    return OpenOutcome(True, "opened", package)


async def wait_for_display(session_getter: Callable[[], Any], *, timeout_s: float = WINDOW_WAIT_S, poll_s: float = WINDOW_POLL_S) -> str | None:
    """The display a window receives intents on: the phone's own (0) while its app is on the phone, else its virtual display. Waits for a
    window that is still being opened; None when it has none after `timeout_s`."""
    deadline = time.monotonic() + timeout_s
    while True:
        session = session_getter()
        if session is not None and not session.closing:
            display = "0" if session.state.handoff_to_phone else str(session.state.display_id or "")
            if display.isdigit():
                return display
        if time.monotonic() >= deadline:
            return None
        await asyncio.sleep(poll_s)
