"""The message loop of one DevTools connection: replies routed by tag, browser events by method."""
from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any


from ...privacy import host_only

if TYPE_CHECKING:
    pass
from .common import (
    log,
    _FRONT_WAIT_MS,
    _layout_fits,
    _MOBILE_HOSTS,
)
from .scripts import (
    _restore_script,
)
from .variants import (
    _learn_variants,
    _measured_variants,
    _probe_verdict,
    _NARROW_LOOKS,
    _width_reload_verdict,
    _narrowed_verdict,
    _same_page,
)
from .identity import (
    _resume_state,
)
from .client import (
    _value,
    _json_value,
)
from .tab_ops import (
    _DOCUMENT_READY_EVENT,
    _main_frame_navigated,
)
from .session_decisions import DecisionMixin
if TYPE_CHECKING:
    pass


class TabSession(DecisionMixin):
    async def on_reply(self, msg: dict[str, Any]) -> None:
        """An answer to a command this session sent: routed by the tag the command was sent with."""
        tag = self.pending.pop(msg["id"], None)
        if tag is None:
            return
        kind, session_id = tag
        if kind == "targets":
            await self._on_targets(msg)
        elif kind == "fit" and session_id:
            await self._on_fit(msg, session_id)
        elif kind == "front" and session_id:
            await self._on_front(msg, session_id)
        elif kind == "stale" and session_id:
            await self._on_stale(msg, session_id)
        elif kind == "probe" and session_id:
            await self._on_probe(msg, session_id)
        elif kind == "held" and session_id:
            await self._on_held(msg, session_id)
        elif kind == "recheck" and session_id:
            await self._on_recheck(msg, session_id)
        elif kind in ("state", "state2") and session_id:
            await self._on_state(kind, msg, session_id)

    async def _on_targets(self, msg: dict[str, Any]) -> None:
        self.initial = set()
        for info in (msg.get("result") or {}).get("targetInfos", []):
            if info.get("type") == "page" and str(info.get("url", "")).startswith(("http://", "https://")):
                self.initial.add(info["targetId"])
                await self.send("Target.attachToTarget", {"targetId": info["targetId"], "flatten": True})
        self.maybe_settled()

    async def _on_fit(self, msg: dict[str, Any], session_id: str) -> None:
        state = self.fits_pending.pop(session_id, None)
        watchdog = self.watchdogs.pop(session_id, None)
        if watchdog is not None:
            watchdog.cancel()
        if state is None:
            return                   # the timer already let it go
        now = _json_value(msg)
        if isinstance(now, dict) and _layout_fits(now.get("iw"), now.get("sw")) is False:
            await self.start_reload(session_id, state, f"sayfa ekrana oturmuyor: yüklendiği kipte kaldı "
                                                  f"({now.get('iw')} > {now.get('sw')} css px)")
        elif self.w._resume is not None:
            before = _resume_state(self.w._resume)
            # Younger than the CAPTURE, not merely young: a page loaded a few seconds before the move is the very
            # document the user saw (measured 2026-11-10: taken for a reload, its width check was skipped and three
            # pages kept 78-103 px of nothing under them). Ages, not clocks: the phone's and this machine's differ.
            stamp = self.w._resume.get("captured_at") if isinstance(self.w._resume, dict) else None
            since = state.get("since")
            fresh = (isinstance(since, (int, float)) and not isinstance(since, bool)
                     and isinstance(stamp, (int, float)) and since / 1000 < time.time() - stamp)
            if (before is not None and fresh and self.w._this_move()
                    and _same_page(before["url"], str(state.get("url", "")))):
                # The document is younger than the change: the app (or the browser) reloaded the page by itself
                # while the window changed — it stands at its top. What was read before goes back, once
                # (`__odxRestored`: a restore that already ran is not run again).
                await self.send("Runtime.evaluate", {"expression": _restore_script(before), "userGesture": True},
                           session_id)
                log.info("♻️ [CDP_WATCHER] %s sayfası pencere değişirken yeniden yüklenmiş — kaldığı yer geri konuyor",
                         host_only(state.get("url", "")))
            else:
                # The right site at the right viewport — and still the document of before the change: it may keep
                # sizes it measured at the width it had then (a phone-sized window and the phone are both the
                # mobile site).
                self.watch_width(session_id, state)
        self.finish(session_id)

    async def _on_front(self, msg: dict[str, Any], session_id: str) -> None:
        if _value(msg) == "visible":
            before = _resume_state(self.w._resume)
            if before is not None and self.w._this_move():
                self.watch_width(session_id, before)

    async def _on_stale(self, msg: dict[str, Any], session_id: str) -> None:
        state = self.stale_states.get(session_id)
        now = _json_value(msg)
        if state is not None and isinstance(now, dict):
            why = _width_reload_verdict(state.get("vw"), now.get("vw"), now.get("c"))
            if not why:
                # the small gaps: only against the read of before the change, and only when a second look agrees
                narrow = _narrowed_verdict(state.get("vw"), now.get("vw"), now.get("c"), state.get("stale"))
                state["narrow_looks"] = state.get("narrow_looks", 0) + 1 if narrow else 0
                why = narrow if narrow and state["narrow_looks"] >= _NARROW_LOOKS else None
            if why:
                self.stale_states.pop(session_id, None)      # one reload; the looks still out are ignored
                await self.start_reload(session_id, state, why)

    async def _on_probe(self, msg: dict[str, Any], session_id: str) -> None:
        state = self.probes.pop(session_id, None)
        watchdog = self.watchdogs.pop(session_id, None)
        if watchdog is not None:
            watchdog.cancel()
        if state is None:
            return                   # the timer already reloaded this tab
        answer = _json_value(msg)
        known = state.get("known")
        if known is None:       # a real measurement: the site's answer for the next handoff
            _learn_variants(str(state.get("url", "")), self.want_mobile, *_measured_variants(state.get("fp"), answer))
        must_reload, why = _probe_verdict(state.get("fp"), answer, check_layout=self.want_mobile, known=known)
        if must_reload:
            await self.start_reload(session_id, state, why)
        else:
            log.info("✅ [CDP_WATCHER: SİTE KİPİ] %s sekmesi iki kimlikle de aynı sayfa — karar=atla (%s); ölçek ve kimlik yeterli",
                     host_only(state.get("url", "")), why)
            self.watch_width(session_id, state)      # (not for a page that is playing or was typed into)
        self.finish(session_id)

    async def _on_held(self, msg: dict[str, Any], session_id: str) -> None:
        # the page's own scroll-restoration setting, read as it was held off: its restore gives it back
        value = _value(msg)
        held = self.reloading.get(session_id)
        if held is not None and value in ("auto", "manual"):
            held["sr"] = value

    async def _on_recheck(self, msg: dict[str, Any], session_id: str) -> None:
        # The stored "same page" answer, measured again behind the decision: kept fresh, and corrected where the site
        # changed — the page is then reloaded in this very handoff, never later than the measurement alone would have.
        state = self.rechecks.pop(session_id, None)
        if state is None:
            return               # reloaded meanwhile (or a new document): nothing to correct
        answer = _json_value(msg)
        differs, why = _measured_variants(state.get("fp"), answer)
        _learn_variants(str(state.get("url", "")), self.want_mobile, differs, why)
        if differs:
            if session_id in self.probes:
                self.probes[session_id]["known"] = (True, why)     # the layout answer still to come must reload
            elif session_id not in self.reloading:
                self.stale_states.pop(session_id, None)
                await self.start_reload(session_id, state, f"önbellekteki karar eskimiş — {why}")

    async def _on_state(self, kind: str, msg: dict[str, Any], session_id: str) -> None:
        if kind == "state2" and session_id not in self.awaiting_front:
            return                   # the tab in front was found meanwhile; this one is not it
        self.awaiting_front.pop(session_id, None)
        state = _json_value(msg) or {}
        # The site the tab was LOADED as: the user agent it reports now says what the browser would send,
        # not what it sent — a page carried out of a wide window can be the m. site under a desktop agent.
        tab_mobile = state.get("mobile") is not False or str(state.get("host", "")).startswith(_MOBILE_HOSTS)
        wrong_site = bool(state) and tab_mobile != self.want_mobile
        front = bool(state.get("visible")) and str(state.get("url", "")).startswith(("http://", "https://"))
        if front:
            self.w._front_seen = True
            self.front_sessions.add(session_id)
            self.drop_awaiting_front()
        if kind == "state" or (front and wrong_site):
            await self.put_in_place(session_id, tab_mobile, reload=wrong_site and front)
        if kind == "state" and wrong_site and not front and not self.w._front_seen:
            # Hidden right now — but the browser lags a moment behind the app's task move, so this may still be the tab
            # in front. Ask once more and let the page itself wait for its visibility; until then it holds the settle.
            target_id = self.target_of(session_id)
            if target_id:
                self.awaiting_front[session_id] = target_id
                await self.send("Runtime.evaluate", {
                    "expression": self.state_question(str(state.get("url", "")), wait_ms=_FRONT_WAIT_MS),
                    "awaitPromise": True, "returnByValue": True,
                }, session_id, tag=("state2", session_id))
                return
        if wrong_site and front:
            await self.decide(session_id, state)
            if session_id in self.probes:
                return               # the measurement is out; the tab is handled when it answers
        elif front:
            await self.check_fit(session_id, state)
            return                   # handled when the fit check answers (or its timer runs out)
        self.finish(session_id)

    async def on_event(self, msg: dict[str, Any]) -> None:
        """Something the browser reported on its own: a new document, a document that is ready, a tab that came or went."""
        method = msg.get("method")
        if method == "Page.frameNavigated":
            # The tab's main frame holds a NEW document (the one-shot width reload after a handoff, the user's own reload, the
            # site itself): it is laid out for the width it has now. The looks still out were for the old one — judging the
            # new document while it loads (its boxes have no content yet) would reload it a second time. A measurement
            # behind a kept page has nothing left to correct either.
            if _main_frame_navigated(msg):
                sid = msg.get("sessionId")
                self.stale_states.pop(sid, None)
                self.rechecks.pop(sid, None)
                if sid in self.reloading or sid in self.resume_on_load:
                    self.committed.add(sid)
            return
        sid = msg.get("sessionId")
        if method == _DOCUMENT_READY_EVENT and sid in self.committed and sid in self.reloading:
            # The document OUR reload asked for is ready: what it showed goes back now (the restore waits for whatever it
            # names itself; the browser's own restoration of the reload was held off) — and the watcher is settled, the
            # handoff need not wait for every picture of the page.
            self.committed.discard(sid)
            await self.send("Runtime.evaluate", {"expression": _restore_script(self.reloading.pop(sid)), "userGesture": True}, sid)
            self.maybe_settled()
            return
        if method == "Page.loadEventFired" and sid in self.committed and sid in self.resume_on_load:
            # A tab the APP re-created: its own restoration (the browser's saved tab state) lands at the load event — ours
            # goes after it, never under it.
            self.committed.discard(sid)
            await self.send("Runtime.evaluate", {"expression": _restore_script(self.resume_on_load.pop(sid)), "userGesture": True}, sid)
            return
        if method == "Target.detachedFromTarget":
            self.forget((msg.get("params") or {}).get("sessionId"))
            return
        if method != "Target.attachedToTarget":
            return
        await self._on_attached(msg.get("params", {}))

    async def _on_attached(self, params: dict[str, Any]) -> None:
        session_id = params.get("sessionId")
        info = params.get("targetInfo", {})
        if not session_id:
            return
        self.w._sessions.add(session_id)
        waiting = bool(params.get("waitingForDebugger"))
        target_id = info.get("targetId")
        if info.get("type") == "iframe":
            # A cross-origin frame is a target of its own and gets NONE of its page's overrides unless given them: the Cloudflare
            # check saw the browser's REAL client hints (model, Android version) while its page said something else. The identity
            # is the same for the whole page now. (The scale cannot follow: Chrome refuses setDeviceMetricsOverride on a frame
            # target — "can only be executed on top-level targets" — so a frame keeps the browser's own scale.)
            self.w._frame_sessions.add(session_id)
            if self.ua_params:
                await self.send("Emulation.setUserAgentOverride", self.ua_params, session_id)
            await self.watch_frames(session_id)
            if waiting:
                await self.send("Runtime.runIfWaitingForDebugger", {}, session_id)
            return
        if target_id in self.attached and not waiting:
            # The browser auto-attached this open tab (setAutoAttach) AND we attached it from the target list: two
            # sessions for one tab made two reloads and two restores run against each other.
            return
        if target_id:
            self.attached[target_id] = session_id
        if info.get("type") == "page":
            self.w._page_sessions.add(session_id)
            await self.watch_frames(session_id)
            if waiting:
                # A tab created now: this mode's user agent + scale BEFORE it loads, then let it run.
                await self.put_in_place(session_id, self.want_mobile, reload=False)
                log.info("🆕 [CDP_WATCHER: YENİ SEKME] %s yüklenmeden %s kimliğiyle başlatıldı",
                         host_only(info.get("url", "")), "telefon" if self.want_mobile else "masaüstü")
                # A browser that rebuilds its activity on the density change re-creates its tabs (new targets at the old
                # address, loaded from the top): the tab the user was looking at gets what it showed back once it has loaded.
                resume = self.w._resume_for(str(info.get("url", "")))
                if resume is not None:
                    self.resume_on_load[session_id] = resume
                    await self.send("Page.enable", {}, session_id)
            else:
                await self.send("Runtime.evaluate", {
                    "expression": self.state_question(str(info.get("url", ""))),
                    "awaitPromise": True, "returnByValue": True,
                }, session_id, tag=("state", session_id))
        if waiting:
            await self.send("Runtime.runIfWaitingForDebugger", {}, session_id)   # EVERY paused target, or it hangs
