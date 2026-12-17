"""What one DevTools connection of a tab watcher knows, and the basic moves on a tab."""
from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any



if TYPE_CHECKING:
    pass
from .common import (
    log,
    _SKIP_REDUNDANT_RELOAD,
    _LOADED_AS_JS,
)
from .scripts import (
    _tab_state_js,
)
from .variants import (
    _known_variants,
)
if TYPE_CHECKING:
    from .watcher import BrowserTabAutoAttachWatcher


class SessionBase:
    """State of ONE browser-level connection (a reconnect makes a new one) and the helpers every step uses.
    ``self.w`` is the watcher that owns it: mode, scale, the capture, readiness."""

    def __init__(self, watcher: BrowserTabAutoAttachWatcher, ws: Any, want_mobile: bool, ua_params: dict[str, Any] | None) -> None:
        self.w = watcher
        self.ws = ws
        self.want_mobile = want_mobile
        self.ua_params = ua_params
        self.req_id = 0
        self.frame_watch_id = 800000   # its own id range: the watch for frames must not shift the ids of the commands a tab's flow counts on
        self.pending: dict[int, tuple[str, str | None]] = {}
        self.reloading: dict[str, dict[str, Any]] = {}      # session -> the state to put back once its reload has loaded
        self.resume_on_load: dict[str, dict[str, Any]] = {}  # session -> the state to put back once a tab the APP re-created has loaded
        self.attached: dict[str, str] = {}                  # targetId -> session: a tab is handled ONCE (see EventsMixin._on_attached)
        self.initial: set[str] | None = None                # targetIds of the tabs open at the start that still wait for their turn
        self.probes: dict[str, dict[str, Any]] = {}         # session -> tab state, while the "does a reload change anything?" measurement runs
        self.stale_states: dict[str, dict[str, Any]] = {}   # session -> tab state, while the "is the page still sized for the old width?" read runs
        self.watchdogs: dict[str, asyncio.Task] = {}        # session -> the timer that reloads when that measurement never answers
        self.fits_pending: dict[str, dict[str, Any]] = {}   # session -> tab state, while the "does the layout fit this place?" check runs
        self.awaiting_front: dict[str, str] = {}            # session -> targetId of a hidden tab asked a second time (it may be the front tab)
        self.committed: set[str] = set()                    # reloading / re-created tabs whose NEW document has arrived (its ready event is theirs)
        self.rechecks: dict[str, dict[str, Any]] = {}       # session -> tab state, while a stored "same page" answer is measured again behind the decision
        self.front_sessions: set[str] = set()               # sessions of the tab(s) the user is looking at
        self.stamped: set[str] = set()                      # page sessions whose new documents record what they were loaded as

    def maybe_settled(self) -> None:
        # Settled = the tab in front is handled (and nothing is reloading). The other open tabs are behind it: a browser can hold
        # a dozen, most of them frozen and never answering (Samsung Internet and Chrome alike) — waiting for them delayed every
        # handoff by the whole settle timeout. They get their mode when they come to life (their state answer applies it).
        if self.initial is not None and (not self.initial or self.w._front_done) and not self.reloading:
            self.w._settled.set()

    def target_of(self, session_id: str) -> str | None:
        return next((t for t, sid in self.attached.items() if sid == session_id), None)

    def finish(self, session_id: str) -> None:
        """The tab is handled (its mode set, its reload decided): it no longer holds the watcher back from being settled."""
        if self.initial is not None:
            self.initial.discard(self.target_of(session_id))
        if session_id in self.front_sessions:
            self.w._front_done = True
        self.maybe_settled()

    def drop_awaiting_front(self) -> None:
        """The tab in front was found: hidden tabs still waiting for their visibility cannot be it."""
        for target_id in self.awaiting_front.values():
            if self.initial is not None:
                self.initial.discard(target_id)
        self.awaiting_front.clear()
        self.maybe_settled()

    def forget(self, session_id: str) -> None:
        """A closed tab holds nothing back: a reload or a question it will never answer kept the watcher unsettled."""
        target_id = self.target_of(session_id)
        self.attached.pop(target_id, None)
        if self.initial is not None:
            self.initial.discard(target_id)
        if (watchdog := self.watchdogs.pop(session_id, None)) is not None:
            watchdog.cancel()
        for records in (self.reloading, self.resume_on_load, self.probes, self.stale_states, self.fits_pending, self.awaiting_front, self.rechecks):
            records.pop(session_id, None)
        for group in (self.w._sessions, self.w._page_sessions, self.w._frame_sessions, self.committed, self.front_sessions, self.stamped):
            group.discard(session_id)
        self.maybe_settled()

    async def send(self, method: str, params: dict[str, Any] | None = None, session_id: str | None = None,
                   tag: tuple[str, str | None] | None = None) -> int:
        self.req_id += 1
        msg: dict[str, Any] = {"id": self.req_id, "method": method, "params": params or {}}
        if session_id:
            msg["sessionId"] = session_id
        if tag:
            self.pending[self.req_id] = tag
        await self.ws.send(json.dumps(msg))
        return self.req_id

    def scale_params(self, mobile: bool) -> dict[str, Any]:
        # The place's real density, not divided by Chrome's desktop zoom (see the note above `_LOADED_AS_JS`)
        return {"width": 0, "height": 0, "deviceScaleFactor": self.w._phone_dpr, "mobile": mobile}

    async def stamp(self, session_id: str) -> None:
        """Every document this tab creates from now on records the identity it was loaded with (`__odxLoadedAs`)."""
        if session_id in self.stamped:
            return
        self.stamped.add(session_id)
        await self.send("Page.enable", {}, session_id)
        await self.send("Page.addScriptToEvaluateOnNewDocument", {"source": _LOADED_AS_JS}, session_id)

    def state_question(self, url: str, wait_ms: int = 0) -> str:
        """The state question for a tab at ``url``. A site whose answer is stored is not fetched while the user waits: "differs"
        needs no baseline at all, "same" only reports the one the capture started (for the recheck behind the decision)."""
        known = _known_variants(url, self.want_mobile)
        return _tab_state_js(self.want_mobile, wait_ms=wait_ms, with_fp=_SKIP_REDUNDANT_RELOAD and not (known is not None and known[0]),
                             fetch=known is None)

    async def watch_frames(self, session_id: str) -> None:
        """The session's cross-origin frames (a bot check, an ad, a player) are attached too, paused at their start: each gets the page's identity."""
        self.frame_watch_id += 1
        await self.ws.send(json.dumps({
            "id": self.frame_watch_id, "method": "Target.setAutoAttach", "sessionId": session_id,
            "params": {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True},
        }))

    async def put_in_place(self, session_id: str, tab_mobile: bool, *, reload: bool) -> None:
        """The user agent of this watcher's mode and the scale (phone or window). ``reload``: the tab is the one in front and was
        loaded as the other site — it is scaled as THIS mode's site (the decision whether it must also be reloaded follows)."""
        if self.ua_params:
            await self.send("Emulation.setUserAgentOverride", self.ua_params, session_id)
        if self.w._phone_dpr:
            # A tab that stays the other site (not reloaded) is scaled in the layout it runs in; a window's tab gets the real density
            # of its window.
            mobile_flag = (True if reload else tab_mobile) if self.want_mobile else False
            await self.send("Emulation.setDeviceMetricsOverride", self.scale_params(mobile_flag), session_id)
            await self.send("Emulation.resetPageScaleFactor", {}, session_id)       # see apply_scale: no zoom carried over
        await self.stamp(session_id)

    async def apply_scale(self) -> None:
        """The window changed size / density (``set_scale``): every page tab gets the new scale."""
        try:
            for page_session in list(self.w._page_sessions):
                await self.send("Emulation.setDeviceMetricsOverride", self.scale_params(self.want_mobile), page_session)
                # A page keeps its pinch-zoom across a change of width / density: after a resize it could stand zoomed in as if the
                # user had pinched it. Back to the page's own initial scale (1, or what its viewport tag asks).
                await self.send("Emulation.resetPageScaleFactor", {}, page_session)
        except Exception as exc:  # noqa: BLE001 — the socket may be gone; the watcher's own loop reports that
            log.debug("[CDP_WATCHER] pencere ölçeği güncellenemedi: %s", exc)
