"""Whether the tab in front has to be reloaded, and the checks and timers that decide it."""
from __future__ import annotations

import asyncio
import re
from typing import TYPE_CHECKING, Any


from ...events import spawn_background
from ...privacy import host_only

if TYPE_CHECKING:
    pass
from .common import (
    log,
    _SKIP_REDUNDANT_RELOAD,
    _PROBE_TIMEOUT_S,
    _FRESH_LOAD_MS,
    _FIT_JS,
    _STALE_LOOKS,
    _STALE_LOOK_EVERY_S,
    _FIT_TIMEOUT_S,
    _MOBILE_HOSTS,
)
from .scripts import (
    _probe_js,
    _STALE_WIDTH_PROBE_JS,
    _HOLD_SCROLL_RESTORATION_JS,
)
from .variants import (
    _known_variants,
    _same_page,
)
from .identity import (
    _mobile_site_url,
    _retime_url,
    _resume_state,
)
from .session_base import SessionBase


# A link that works once (a confirmation e-mail, a sign-in): asked for a second time it is spent.
_ONE_TIME = re.compile(r"[?&#](?:\w*token|code|otp|nonce|ticket|\w*signature)=[^&#]{12,}", re.IGNORECASE)


def _must_stay(state: dict[str, Any], resume: dict[str, Any] | None) -> str | None:
    """Why this page must not be loaded again by itself, or None. The user can still change its site (the shortcut)."""
    url = str(state.get("url", ""))
    if state.get("dirty") or (resume is not None and resume.get("dirty") and _same_page(str(resume["url"]), url)):
        return "yazılmış metin var"
    return "tek kullanımlık adres" if _ONE_TIME.search(url) else None


class DecisionMixin(SessionBase):
    async def start_reload(self, session_id: str, state: dict[str, Any], reason: str) -> None:
        """Gives the tab in front the right site, with its video / scroll put back once it has loaded."""
        url = str(state.get("url", ""))
        # Where the user was is what they SAW before the move — read in the place they left (`self._resume`). The state read now
        # comes from the page after the move: in the other place's layout (a desktop page kept 972 px wide on a 380 px phone, a
        # page the APP just reloaded at the top with its video at 0), so its probes describe something else. The capture is the
        # truth for the same page during this transition (a handoff, a reclaim, a resize — each brings its own capture).
        resume = _resume_state(self.w._resume)
        kept = _must_stay(state, resume if self.w._this_move() else None)
        if kept is not None:
            self.rechecks.pop(session_id, None)
            log.info("✋ [CDP_WATCHER: SİTE KİPİ] %s sekmesi olduğu gibi kalıyor (%s; istenen sebep: %s)", host_only(url), kept, reason)
            return
        fresh = isinstance(state.get("since"), (int, float)) and state["since"] < _FRESH_LOAD_MS
        this_move = self.w._this_move()
        if resume is not None and (fresh or this_move) and _same_page(resume["url"], url):
            state = {**state, **{k: resume[k] for k in ("t", "playing", "y", "c", "l")}}
        self.reloading[session_id] = state
        self.committed.discard(session_id)          # its restore waits for the document this reload brings
        self.rechecks.pop(session_id, None)         # a measurement behind a kept page has nothing left to correct
        self.w._reloaded_front = True
        await self.send("Page.enable", {}, session_id)
        target_url = _mobile_site_url(url) if self.want_mobile else None
        # A site that starts at its address' own `t=` would send the video back to that second after the restore: the address
        # gets the second the video is at (a different address, so a navigation, not a reload — the cache is not an issue)
        resume_url = _retime_url(target_url or url, state.get("t"))
        if resume_url or target_url:
            await self.send("Page.navigate", {"url": resume_url or target_url}, session_id)     # a new entry: nothing restores it
        else:
            # the browser's own scroll restoration of this reload would land at the load event, over ours: held off first
            await self.send("Runtime.evaluate", {"expression": _HOLD_SCROLL_RESTORATION_JS, "returnByValue": True}, session_id,
                       tag=("held", session_id))
            await self.send("Page.reload", {"ignoreCache": False}, session_id)
        log.info("🔁 [CDP_WATCHER: SİTE KİPİ] %s sekmesi %s siteye çevriliyor — karar=reload, sebep=%s (video ve kaydırma korunacak)",
                 host_only(state.get("url", "")), "mobil" if self.want_mobile else "masaüstü", reason)

    def watch_width(self, session_id: str, state: dict[str, Any]) -> None:
        """Starts ``stale_check`` for a tab that keeps its document across a change of width (the same page under both identities, a
        page that already is this place's site, a window that only changed size). The tab is registered HERE, before the check's
        first step runs: from this moment a new document in the tab (Page.frameNavigated) ends the check.

        What it is compared with is what the user SAW the page as — the capture made before the change (the tab's own state is read
        after it and already has the new width: the check never looked): its width, and its px-sized boxes as they were."""
        if state.get("playing") or state.get("dirty") or state.get("media"):
            return                             # a reload would cut what is playing or lose what was typed
        resume = _resume_state(self.w._resume)
        if (resume is not None and resume.get("vw") and _same_page(str(resume["url"]), str(state.get("url", "")))
                and self.w._this_move()):
            if resume.get("dirty") or resume.get("media"):
                return
            state = {**state, "vw": resume["vw"], "stale": resume.get("stale")}
        else:
            state = dict(state)                # its own copy: the looks keep a count in it
        self.stale_states[session_id] = state
        spawn_background(self.stale_check(session_id, state), "cdp-stale-width")

    async def stale_check(self, session_id: str, state: dict[str, Any]) -> None:
        """A tab that keeps its document after the window became another width: once the new scale has settled, is the page still
        sized for the old width (sizes it measured in script at load)? The answers arrive as ('stale', session).

        It is asked a few times: a page's boxes come back from `content-visibility: auto` and its pictures (a reader that draws them
        in a closed shadow root) are laid out again only a moment after the move (measured 2026-11-04: a manga chapter kept its DeX
        `min-height: 1500px` boxes on the phone, 787 px of gap under every 713 px page, unseen by a single look 0.7 s after the move)."""
        try:
            await asyncio.sleep(0.7)
            for _ in range(_STALE_LOOKS):
                if self.stale_states.get(session_id) is not state:
                    return                     # reloaded already, the tab went away, or a newer change watches it now
                await self.send("Runtime.evaluate", {"expression": _STALE_WIDTH_PROBE_JS, "returnByValue": True}, session_id,
                           tag=("stale", session_id))
                await asyncio.sleep(_STALE_LOOK_EVERY_S)
            if self.stale_states.get(session_id) is state:
                self.stale_states.pop(session_id, None)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — the socket may be gone; the watcher's own loop reports that
            log.debug("[CDP_WATCHER] genişlik denetimi: %s", exc)

    async def on_moved(self) -> None:
        """The window changed size (``moved``) and this watcher lives on: which tab is in front NOW is asked of every page tab (the
        one that was in front when the watcher started may be another by now); the one that says so is watched like after a move."""
        try:
            for page_session in list(self.w._page_sessions):
                await self.send("Runtime.evaluate", {"expression": "document.visibilityState", "returnByValue": True}, page_session,
                           tag=("front", page_session))
        except Exception as exc:  # noqa: BLE001 — the socket may be gone; the watcher's own loop reports that
            log.debug("[CDP_WATCHER] boyut değişimi sonrası denetim başlatılamadı: %s", exc)

    async def probe_watchdog(self, session_id: str) -> None:
        """The measurement never answered (a page that blocks fetch, a frozen renderer): reload — the safe answer."""
        try:
            await asyncio.sleep(_PROBE_TIMEOUT_S)
            state = self.probes.pop(session_id, None)
            self.watchdogs.pop(session_id, None)
            if state is None:
                return
            await self.start_reload(session_id, state, "ölçüm zaman aşımı")
            self.finish(session_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — the socket may be gone; the watcher's own loop reports that
            log.debug("[CDP_WATCHER] ölçüm zamanlayıcısı: %s", exc)

    async def fit_watchdog(self, session_id: str) -> None:
        """The fit check never answered (a frozen renderer): the tab is left as it is and no longer holds the settle."""
        try:
            await asyncio.sleep(_FIT_TIMEOUT_S)
            self.watchdogs.pop(session_id, None)
            if self.fits_pending.pop(session_id, None) is not None:
                self.finish(session_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — the socket may be gone; the watcher's own loop reports that
            log.debug("[CDP_WATCHER] yerleşim denetimi zamanlayıcısı: %s", exc)

    async def check_fit(self, session_id: str, state: dict[str, Any]) -> None:
        """The tab in front reads as THIS place's site — but what it says may not be what it was loaded as (a page loaded before any
        watcher, or read while the other watcher's identity was still on it). Its layout decides: wider than the screen = it kept
        the viewport of the other place, and only a reload gives it this place's (its scroll and video are put back)."""
        self.fits_pending[session_id] = state
        await self.send("Runtime.evaluate", {"expression": _FIT_JS, "awaitPromise": True, "returnByValue": True}, session_id,
                   tag=("fit", session_id))
        self.watchdogs[session_id] = asyncio.create_task(self.fit_watchdog(session_id))

    async def decide(self, session_id: str, state: dict[str, Any]) -> None:
        """The tab in front was loaded as the other site. Certain reasons reload at once; otherwise the page is asked whether a
        reload would change anything (its own address fetched under the old identity — by the capture, or by its state answer —
        and again now). A site measured before (`_known_variants`) is not fetched on the critical path: "differs" reloads at
        once, "same" has only its layout checked — and is measured again behind the decision when a baseline exists."""
        url, host = str(state.get("url", "")), str(state.get("host", ""))
        if self.want_mobile and _mobile_site_url(url) is not None:
            sure = "adreste masaüstü bayrağı var"
        elif not self.want_mobile and host.startswith(_MOBILE_HOSTS):
            sure = "mobil site (m.) pencerede"
        else:
            sure = None
        known = _known_variants(url, self.want_mobile) if sure is None and _SKIP_REDUNDANT_RELOAD else None
        if known is not None and known[0]:
            sure = f"önbellek: {known[1]}"
        has_baseline = isinstance(state.get("fp"), dict) or state.get("base") is True
        if sure is None and _SKIP_REDUNDANT_RELOAD and (known is not None or has_baseline):
            self.probes[session_id] = {**state, "known": known}
            await self.send("Runtime.evaluate", {"expression": _probe_js(self.want_mobile, fetch=known is None), "awaitPromise": True,
                                            "returnByValue": True}, session_id, tag=("probe", session_id))
            self.watchdogs[session_id] = asyncio.create_task(self.probe_watchdog(session_id))
            if known is not None and has_baseline:
                self.rechecks[session_id] = state
                await self.send("Runtime.evaluate", {"expression": _probe_js(self.want_mobile), "awaitPromise": True, "returnByValue": True},
                           session_id, tag=("recheck", session_id))
            return
        await self.start_reload(session_id, state, sure or ("ölçüm kapalı" if not _SKIP_REDUNDANT_RELOAD else "ölçüm alınamadı"))
        self.finish(session_id)
