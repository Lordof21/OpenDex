"""BrowserTabAutoAttachWatcher: the long-lived watcher of one browser. Its per-connection work is in session*.py."""
from __future__ import annotations

import asyncio
import contextlib
import json
import time
from typing import TYPE_CHECKING, Any

import websockets

from ...events import spawn_background


if TYPE_CHECKING:
    from ...device.adb import Adb
from .common import (
    log,
    _RESUME_WINDOW_S,
    _RECONNECT_BACKOFF_S,
    _RECONNECT_GIVE_UP_S,
    _WATCHER_CLOSE_TIMEOUT_S,
    _active_watchers,
    _HANDOVER_WAIT_S,
)
from .variants import (
    _same_page,
)
from .identity import (
    _mobile_ua_metadata,
    _desktop_ua,
    _device_identity,
    _resume_state,
)
from .client import (
    _local_ws,
    get_json,
    _remove_forward_safe,
)
from .session import TabSession


class BrowserTabAutoAttachWatcher:
    """A persistent browser-level DevTools session that keeps EVERY tab of a browser in the mode its place needs — the existing
    ones and the ones opened later — while it lives. ``mode``:

    "mobile" (the browser stands on the phone). Chrome decides its tablet mode per PROCESS (smallest width >= 600 dp): a process
    that lived in a wide DeX window carries a x1.2 page scale (dpr 3.8475 against the phone's 3.206) and the DESKTOP SITE onto the
    phone. Measured on the phone:
      * `Emulation.setDeviceMetricsOverride({width:0, height:0, deviceScaleFactor: native, mobile})` puts an open tab at the
        native scale at once (innerWidth 317 -> 380, dpr 3.206) with its JS state, timers, input text and scroll position
        intact — nothing is reloaded and no style is written into the page;
      * a NEW tab is paused at creation (`Target.setAutoAttach` with `waitForDebuggerOnStart`), given the browser's own mobile
        user agent plus the same scale override, and then resumed: it loads as the mobile site at the native scale from its
        first byte. (A paused target answers only once resumed, so the commands are sent without waiting for replies.)

    "desktop" (the browser stands in a DeX window): tabs the phone loaded as the MOBILE site get the desktop user agent, new tabs
    too (Chrome's tablet mode already does that for them, the override makes it certain and keeps it across navigations).

    A tab that is loaded as the other site than its place needs (a desktop-site tab carried to the phone, a mobile tab carried
    into a window) cannot be fixed by layout alone: the site itself differs (m. / www.). The tab the user is LOOKING at is therefore
    reloaded under the new user agent, and what a reload would lose — the video's second and play state, the scroll position (window
    AND inner containers, which is where chat UIs and feeds scroll) — is put back (`_restore_script`). The other tabs get the user
    agent (so their next load is right) and their scale only.

    A reload is not always needed: a responsive site (claude.ai) serves one page whatever the identity, and its layout already follows the
    size. So the tab in front fetches its own address once BEFORE the identity changes and once after; the pages are compared by
    structure and text (`_variants_differ`), and the reload is skipped only when they are the same and the page fits. Certain reasons
    (a `m.` host in a window, `app=desktop` in the address) reload at once; anything uncertain — no measurement, an answer that never
    comes, a different page — reloads, as it always did. A tab that says "hidden" right after the app's task moved is asked once more,
    letting the page wait for its visibility, so the tab in front is not left on the wrong site.

    Overrides are scoped to this session: stopping the watcher (or losing the connection) drops them all.

    ``phone_dpr``: the density / 160 the watcher's PLACE has — the phone's own (mobile mode) or the window's (desktop mode). It is applied
    to every tab as a device-scale override. On the phone it is what removes the DeX window's scale: Chrome shows a desktop-mode tab at
    120% (measured: dpr 3.848 on a 3.206 display), and the override with `mobile: true` puts the page at the phone's own 3.206 — text the
    size the phone's own Chrome shows. In a window the override is the window's density and Chrome's own 120% desktop zoom stays (that is
    what a cold-started Chrome shows there too; dividing it out only lowered the resolution, see the note above `_LOADED_AS_JS`). Every
    override is followed by a page-scale reset: no zoom is carried across a move or a resize. A window that changes size or density hands
    the new value to ``set_scale``. None: no scale to apply.

    What a tab was LOADED as (`__odxLoadedAs`, stamped into every document a watcher sees created) decides whether it is the other site;
    the tab in front is also checked against its screen (`_FIT_JS`): a document keeps the viewport it was loaded with, so one wider than
    its screen is reloaded whatever it says it is. A watcher starts reading the tabs only once the previous one of the same browser has
    closed (`_closing_watchers`)."""

    def __init__(self, adb: "Adb", serial: str, socket_name: str, window_id: str, phone_dpr: float | None = None,
                 mode: str = "mobile", place: str = "phone", resume: dict[str, Any] | None = None,
                 after: asyncio.Task | None = None):
        self._started = time.monotonic()
        self._after = after                  # the previous watcher of this browser, still closing: its identity must be off the tabs first
        self._resume = resume                # what the front tab showed BEFORE the change that made the app reload it (`capture_browser_scroll_state`)
        self._resume_at = self._started      # when that change happened: the start, or the last resize this watcher lived through (`moved`)
        self._on_moved: Any = None           # set by the running session: an async callable that looks at the front tab after a resize
        self._place = "window" if place == "window" else "phone"      # whose size this watcher follows: the phone's display or a window's
        self._adb = adb
        self._serial = serial
        self._socket_name = socket_name
        self._window_id = window_id
        self._phone_dpr = phone_dpr
        self._mode = "desktop" if mode == "desktop" else "mobile"
        self._task: asyncio.Task | None = None
        self._stop_event = asyncio.Event()
        self._sessions: set[str] = set()
        self._ready = asyncio.Event()
        self._unreachable = asyncio.Event()  # the last connection attempt failed (it retries in the background): nobody should wait for it
        self._settled = asyncio.Event()      # the tabs open when it started are in their mode (reloads loaded, video put back)
        self._front_seen = False             # a tab reported itself visible: the others cannot be the one in front
        self._front_done = False             # the tab in front has been handled (mode set, reload decided): settling no longer waits for hidden tabs
        self._page_sessions: set[str] = set()                         # sessions of page tabs only (a worker takes no scale)
        self._frame_sessions: set[str] = set()                        # cross-origin frames (a bot check, an ad, a player): their own targets
        self._apply_scale: Any = None        # set by the running session: an async callable that re-sends the scale to every page tab
        self._run_connected = False          # the current connection attempt got as far as listening (a real drop, not a failed try)
        self._connects = 0                   # how many times it has been connected: more than one = it came back after a loss
        self._reloaded_front = False         # this change reloaded the tab in front (see `reloaded_front`)

    def _resume_for(self, url: str) -> dict[str, Any] | None:
        """The state to put back into a tab created now at ``url`` — only within ``_RESUME_WINDOW_S`` of the change it was captured for (the
        app's own rebuild follows the density change at once; a tab the user opens later is not one of its re-created ones)."""
        if self._resume is None or not self._this_move():
            return None
        state = _resume_state(self._resume)
        return state if state is not None and _same_page(state["url"], url) else None

    @property
    def mode(self) -> str:
        return self._mode

    @property
    def place(self) -> str:
        return self._place

    @property
    def reloaded_front(self) -> bool:
        """The change this watcher serves (its start, or the last ``moved``) reloaded the tab in front: that page gets what it showed back
        from its own restore, once its document is ready (`_restore_script`, one writer per document). A layout nudge after it has nothing
        left to do — the callers skip it."""
        return self._reloaded_front

    def set_scale(self, dpr: float | None) -> None:
        """The window this watcher serves changed density: its tabs follow at once (a window's watcher only — the phone's density is
        constant). Safe to call from any async context; a watcher that is not running yet simply starts with the new value."""
        if self._place != "window" or not dpr or dpr == self._phone_dpr:
            return
        self._phone_dpr = dpr
        apply = self._apply_scale
        if apply is not None:
            spawn_background(apply(), name=f"cdp-scale-{self._window_id}")

    def _this_move(self) -> bool:
        """Is the change the capture (``_resume``) was taken for still going on?"""
        return time.monotonic() - self._resume_at <= _RESUME_WINDOW_S

    def moved(self, resume: dict[str, Any] | None) -> None:
        """The window changed size and stays the same class (this watcher lives on): ``resume`` is what its front tab showed just BEFORE.
        The tab in front is then watched for sizes it keeps from the old width, exactly like after a handoff, and reloaded to that place
        if it does. Safe to call from any async context; without a capture nothing is done."""
        if not isinstance(resume, dict):
            return
        self._resume = resume
        self._resume_at = time.monotonic()
        self._reloaded_front = False
        hook = self._on_moved
        if hook is not None:
            spawn_background(hook(), name=f"cdp-moved-{self._window_id}")

    def start(self) -> None:
        if self._task and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(
            self._supervise(), name=f"cdp_tab_watcher_{self._window_id}"
        )

    def stop(self) -> None:
        self._stop_event.set()
        if self._task and not self._task.done():
            self._task.cancel()

    async def wait_ready(self, timeout_s: float = 2.0) -> bool:
        """True once the session is attached and listening (the handoff starts it BEFORE its layout nudge, so the scale is in
        place when the nudge anchors the scroll). False after ``timeout_s`` — or at once when a connection attempt failed: a handoff
        must not hold its move for a browser it cannot reach (the watcher keeps retrying in the background)."""
        if self._ready.is_set():
            return True
        waits = [asyncio.ensure_future(self._ready.wait()), asyncio.ensure_future(self._unreachable.wait())]
        try:
            await asyncio.wait(waits, timeout=timeout_s, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for w in waits:
                w.cancel()
        return self._ready.is_set()

    async def wait_settled(self, timeout_s: float = 4.0) -> bool:
        """True once every tab that was open at the start has been put in this watcher's mode — including the reload of the tab
        in front (its new document ready, its video and scroll sent back). The handoff waits for this before it anchors the scroll — and,
        on a pre-landed handoff, before the task moves: a layout nudge into a page that is reloading is what left a half-desktop,
        half-phone page."""
        try:
            await asyncio.wait_for(self._settled.wait(), timeout_s)
            return True
        except asyncio.TimeoutError:
            return False

    async def _supervise(self) -> None:
        """Keeps the watcher connected for as long as its window lives. Its overrides (identity, scale, the load stamp) belong to ONE DevTools
        session: when the adb link drops or the browser restarts, the session ends and every tab silently goes back to the browser's own
        identity and scale — and nothing ever started a watcher again (measured on the phone, 2026-11-05: the task was dead 3 s after
        `adb kill-server`, still registered, and still dead 12 s after the link was back). It now reconnects with a back-off, and what a
        reconnect finds is judged like at a start: a document stamped with what it was loaded as is not reloaded for nothing, a tab that
        lost its scale gets it again, tabs opened meanwhile get the identity they should have had."""
        since: float | None = None            # when it was last known to be out of reach
        attempt = 0
        try:
            while not self._stop_event.is_set():
                self._run_connected = False
                self._unreachable.clear()
                try:
                    await self._run()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001 — a failed attempt (the phone offline, no DevTools socket) is retried
                    log.debug("[CDP_WATCHER] bağlantı denemesi başarısız: %s", exc)
                if self._stop_event.is_set():
                    return
                if not self._run_connected:
                    self._unreachable.set()
                now = time.monotonic()
                if self._run_connected:
                    since, attempt = now, 0
                    log.info("🔌 [CDP_WATCHER: BAĞLANTI KOPTU] %s için sekme izleyicisinin bağlantısı koptu — yeniden bağlanılacak",
                             self._window_id)
                elif since is None:
                    since = now
                if now - since > _RECONNECT_GIVE_UP_S:
                    log.info("🔌 [CDP_WATCHER: VAZGEÇİLDİ] %s: tarayıcıya %d sn içinde bağlanılamadı", self._window_id, int(_RECONNECT_GIVE_UP_S))
                    return
                delay = _RECONNECT_BACKOFF_S[min(attempt, len(_RECONNECT_BACKOFF_S) - 1)]
                attempt += 1
                await asyncio.sleep(delay)
        finally:
            log.info("🛑 [CDP_WATCHER: DURDURULDU] %s için tab dinleyicisi kapatıldı", self._window_id)
            if _active_watchers.get(self._window_id) is self:       # one that gave up must not stay registered as if it were alive
                _active_watchers.pop(self._window_id, None)

    async def _run(self) -> None:
        # One watcher at a time per browser. The previous one clears its overrides as it closes; reading the tabs while its identity is
        # still on them (or letting its clean-up land after this one's overrides) left a page in the other place's site (measured 2026-11-04:
        # the phone's watcher stopped 90 ms AFTER the window's started, and a mobile page was judged "desktop" and kept).
        if self._after is not None and not self._after.done() and self._after.get_loop() is asyncio.get_running_loop():
            with contextlib.suppress(Exception):
                await asyncio.wait({self._after}, timeout=_HANDOVER_WAIT_S)
        # A new connection starts with no sessions of the old one (a reconnect after a drop must not count tabs that are gone)
        self._sessions.clear()
        self._page_sessions.clear()
        self._frame_sessions.clear()
        self._front_seen = False
        self._front_done = False
        clean_socket = self._socket_name.lstrip("@")
        port = await self._adb.forward(0, f"localabstract:{clean_socket}", serial=self._serial)
        if not port or port <= 0:
            port = 9225
            await self._adb.forward(port, f"localabstract:{clean_socket}", serial=self._serial)

        want_mobile = self._mode == "mobile"
        try:
            ver = await get_json(port, "/json/version", 1.0)
            browser_ws_raw = ver.get("webSocketDebuggerUrl") or f"ws://127.0.0.1:{port}/devtools/browser"
            browser_ws = _local_ws(browser_ws_raw, port)
            user_agent = ver.get("User-Agent")
            browser = ver.get("Browser", "Chrome/0")
            if want_mobile:
                model, android = await _device_identity(self._adb, self._serial)
                ua_params = ({"userAgent": user_agent, "userAgentMetadata": _mobile_ua_metadata(browser, model, android)}
                             if user_agent else None)
            else:
                ua_params = _desktop_ua(browser)

            # The short close timeout: Chrome lets go of this session the moment it hears the close (measured on the phone, 2026-11-10: the
            # overrides were off the tabs 0.6 s after the stop), but the socket itself is not closed back — the default 10 s were spent
            # waiting for that, with the next watcher of the browser held back its whole `_HANDOVER_WAIT_S` every time.
            async with websockets.connect(browser_ws, max_size=None, close_timeout=_WATCHER_CLOSE_TIMEOUT_S) as ws:
                session = TabSession(self, ws, want_mobile, ua_params)
                self._apply_scale = session.apply_scale
                self._on_moved = session.on_moved
                # New tabs are paused at creation; the tabs open now are attached one by one.
                await session.send("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True})
                await session.send("Target.getTargets", tag=("targets", None))
                self._connects += 1
                self._run_connected = True
                log.info(
                    "%s %s için sekme izleyicisi devrede (kip=%s, ölçek=%s, kimlik=%s)",
                    "👁️ [CDP_WATCHER: BAŞLATILDI]" if self._connects == 1 else "🔌 [CDP_WATCHER: YENİDEN BAĞLANDI]",
                    self._window_id, self._mode, self._phone_dpr, "ayarlı" if ua_params else "olduğu gibi",
                )
                self._ready.set()

                try:
                    while not self._stop_event.is_set():
                        msg = json.loads(await ws.recv())
                        if "id" in msg:
                            await session.on_reply(msg)
                        else:
                            await session.on_event(msg)
                finally:
                    self._apply_scale = None
                    self._on_moved = None
                    for timer in session.watchdogs.values():
                        timer.cancel()
                    # The overrides die with the session anyway; clearing first makes the return to a DeX window immediate.
                    with contextlib.suppress(Exception):
                        for number, session_id in enumerate(list(self._sessions)):
                            await ws.send(json.dumps({
                                "id": 900000 + number, "method": "Emulation.clearDeviceMetricsOverride", "params": {},
                                "sessionId": session_id,
                            }))
                        await asyncio.sleep(0.2)
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            log.debug("[CDP_WATCHER] Dinleyici sonlandı: %s", exc)
        finally:
            await _remove_forward_safe(self._adb, self._serial, port)
