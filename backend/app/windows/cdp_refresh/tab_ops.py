"""One-shot operations on the tab in front: capture where it is, nudge its layout, reload it."""
from __future__ import annotations

import asyncio
import contextlib
import json
import time
from typing import TYPE_CHECKING, Any

import websockets

from ...privacy import host_only

if TYPE_CHECKING:
    from ...device.adb import Adb
from .common import (
    log,
    _TAB_OPEN_TIMEOUT_S,
    _BACKGROUND_TABS_BUDGET_S,
    _BACKGROUND_TABS_PARALLEL,
    _SKIP_REDUNDANT_RELOAD,
)
from .scripts import (
    _SCROLL_LIB_JS,
    _build_nudge_script,
    _ADOPT_PROBE_JS,
    _restore_script,
    _HOLD_SCROLL_RESTORATION_JS,
)
from .variants import (
    _known_variants,
    _landed_on_stale_page,
)
from .identity import (
    _retime_url,
    _resume_state,
)
from .client import (
    _local_ws,
    _value,
    _json_value,
    _get_cdp_lock,
    open_cdp_session,
    _send_cdp,
    _web_pages,
    _find_active_page_target,
)


async def capture_browser_scroll_state(
    adb: "Adb",
    serial: str,
    socket_name: str,
    *,
    timeout_s: float = 0.8,
    baseline_for: bool | None = None,
) -> dict[str, Any] | None:
    """Captures the current active browser tab's scroll position, element anchor, and media state.

    ``baseline_for``: the identity the page is about to get (True: the mobile site — a handoff to the phone; False: the desktop site). The
    page then starts the BEFORE half of the "would a reload change anything?" measurement here, under the identity it has now, and keeps it
    running in the background (`odxStartBaseline`): the watcher on the other side reads it instead of fetching the page while the user
    waits. Not started when the site's answer is already known to be "differs" (nothing to measure: it is reloaded).

    Thread-safe and process-isolated via dynamic ephemeral port forwarding.
    Scans all open tabs to target the active visible tab. Never raises.
    """
    async with _get_cdp_lock(serial):
        try:
            async with open_cdp_session(adb, serial, socket_name, timeout_s=timeout_s) as port:
                pages = await _web_pages(port)
                if not pages:
                    return None

                target_page = await _find_active_page_target(port, pages, timeout_s=0.4)
                target_ws_raw = target_page.get("webSocketDebuggerUrl")
                if not target_ws_raw:
                    return None

                ws_url = _local_ws(target_ws_raw, port)
                known = _known_variants(str(target_page.get("url", "")), baseline_for) if baseline_for is not None else None
                start_baseline = (baseline_for is not None and _SKIP_REDUNDANT_RELOAD and not (known is not None and known[0]))
                baseline_js = ("true" if baseline_for else "false") if start_baseline else "null"
                # The short open timeout of every tab socket (websockets' own is 10 s): when no tab said "visible" the target is the first of
                # the list, which may be a frozen one — and this runs at the start of a handoff, under the window lifecycle lock.
                async with websockets.connect(ws_url, open_timeout=_TAB_OPEN_TIMEOUT_S, close_timeout=0.3) as ws:
                    capture_js = (
                        "(() => {"
                        "  const scrollY = window.scrollY;"
                        "  const scrollX = window.scrollX;"
                        # at its top: by what the page scrolls with — a page that scrolls a box of its own has the window at 0 at any place
                        "  const isTop = (odxPos(odxMain()) <= 2);"
                        "  const vid = Array.from(document.querySelectorAll('video')).find(x => x.duration > 0 && isFinite(x.duration));"
                        "  return JSON.stringify({"
                        "    t: vid ? vid.currentTime : null, "
                        "    playing: vid ? (!vid.paused && !vid.ended) : null, "
                        "    targetId: " + json.dumps(target_page.get("id", "")) + ", "
                        "    url: window.location.href, "
                        "    scrollX: scrollX, "
                        "    scrollY: scrollY, "
                        "    isTop: isTop, "
                        "    containers: odxCapture(), "
                        "    locator: odxLocator(), "
                        "    vw: window.innerWidth, "
                        "    dirty: odxTyped(), "
                        "    stale: odxStale(), "       # the px-sized boxes as they are BEFORE the change (see _narrowed_verdict)
                        "    baseline: odxStartBaseline(" + baseline_js + "), "     # started, not waited for
                        "    hasMedia:Array.from(document.querySelectorAll('video, audio')).some(el => !el.paused && !el.ended && el.readyState > 2)"
                        "  });"
                        "})()"
                    )
                    # Where the page really scrolls (an inner container for chat UIs / feeds), not only window.scrollY
                    capture_js = capture_js.replace("(() => {", "(() => {" + _SCROLL_LIB_JS, 1)
                    res = await _send_cdp(ws, "Runtime.evaluate", {"expression": capture_js}, req_id=1, timeout_s=timeout_s)
                    if not res:
                        return None
                    val = _json_value(res)
                    if isinstance(val, dict):
                        val["captured_at"] = time.time()     # a playing video has moved on by the time it is put back
                        return val
        except Exception as exc:
            log.debug("[CDP_REFRESH] Scroll durumu okunamadı: %s", exc)
            return None
    return None


async def refresh_browser_layout_inplace(
    adb: "Adb",
    serial: str,
    socket_name: str,
    *,
    saved_scroll: dict[str, Any] | None = None,
    timeout_s: float = 2.5,
    moved: bool = True,
) -> bool:
    """Connects to the browser's CDP abstract socket, flushes stale cache, and triggers layout re-evaluation.

    Thread-safe and process-isolated via dynamic ephemeral port forwarding.
    Dynamically identifies the active foreground tab across multi-tab sessions,
    instantly enforces scale factor 1.0 (eliminates 1.55x zoom oscillation) and stabilizes the scroll position across
    the entire transition window.

    ``moved``: the browser went to another screen (a handoff, a reclaim). False for a window that only changed size: the field
    its user may be typing in keeps its focus, and the background tabs (which the tab watcher scales anyway) are left asleep.

    Returns True if successfully delivered to the active page tab, False otherwise.
    Never raises; cleans up adb port forward unconditionally.
    """
    async with _get_cdp_lock(serial):
        try:
            async with open_cdp_session(adb, serial, socket_name, timeout_s=timeout_s) as port:
                loop = asyncio.get_running_loop()
                deadline = loop.time() + timeout_s

                pages = await _web_pages(port)
                if not pages:
                    log.debug("[CDP_REFRESH] Açık aktif web sayfası bulunamadı")
                    return False

                # Dynamically resolve the active visible page target
                target_page = await _find_active_page_target(port, pages, timeout_s=0.4)
                target_ws_raw = target_page.get("webSocketDebuggerUrl")
                if not target_ws_raw:
                    return False

                # Normalize ws URL to ephemeral localhost port
                ws_url = _local_ws(target_ws_raw, port)
                nudge_script = _build_nudge_script(saved_scroll, blur=moved)

                # Connect via WebSocket to the active visible tab
                remaining = max(0.5, deadline - loop.time())
                async with websockets.connect(ws_url, open_timeout=_TAB_OPEN_TIMEOUT_S, close_timeout=0.4) as ws:
                    # 0. Ensure foreground page tab activation in Blink
                    with contextlib.suppress(Exception):
                        await _send_cdp(ws, "Page.bringToFront", req_id=85, timeout_s=0.2)

                    # 1. Instantly enforce scale factor 1.0 and reset page scale (clears 1.55x zoom immediately)
                    with contextlib.suppress(Exception):
                        await _send_cdp(ws, "Emulation.setPageScaleFactor", {"pageScaleFactor": 1.0}, req_id=86, timeout_s=0.2)
                        await _send_cdp(ws, "Emulation.resetPageScaleFactor", req_id=87, timeout_s=0.2)

                    # (Page.addScriptToEvaluateOnNewDocument is NOT registered here: it lives only as long as the DevTools
                    # session that added it, and this one closes at the end of the block — only the watcher's persistent
                    # session keeps such a script, see BrowserTabAutoAttachWatcher.)

                    # 3. Evaluate multi-phase layout reflow & scroll anchor script
                    answered = None
                    with contextlib.suppress(Exception):
                        answered = await _send_cdp(
                            ws,
                            "Runtime.evaluate",
                            {"expression": nudge_script},
                            req_id=95,
                            timeout_s=remaining,
                        )

                    # 3b. The page may have been reloaded by the APP (Samsung Internet rebuilds its activity on a density change and
                    # reloads every page — back at the top, the video at 0). The nudge leaves such a page alone (it expects its own
                    # restore, see `_FRESH_LOAD_MS`); when none ran, what was read before the change goes back now.
                    resume = _resume_state(saved_scroll)
                    if resume is not None:
                        with contextlib.suppress(Exception):
                            probe = await _send_cdp(ws, "Runtime.evaluate", {"expression": _ADOPT_PROBE_JS, "returnByValue": True},
                                                    req_id=96, timeout_s=0.4)
                            if _value(probe) == "fresh":
                                # The app may have rebuilt the tab from an OLDER address (a page the user reached without a page load: home -> a
                                # video, a video -> the next). The page is then taken back to the address it was on; the restore follows its load.
                                landed_url = str(target_page.get("url", ""))
                                back_to = _retime_url(resume["url"], resume.get("t")) or resume["url"]
                                navigated = False
                                if _landed_on_stale_page(resume["url"], landed_url):
                                    await _send_cdp(ws, "Page.enable", req_id=88, timeout_s=0.3)
                                    nav = await _send_cdp(ws, "Page.navigate", {"url": back_to}, req_id=89, timeout_s=1.0)
                                    navigated = bool(nav) and "error" not in nav
                                    if navigated:
                                        log.info("↩️ [CDP_REFRESH] Uygulama sekmeyi eski adresten kurdu (%s) — kaldığı adrese (%s) dönülüyor",
                                                 host_only(landed_url), host_only(resume["url"]))
                                        await _restore_after_load(ws, resume, timeout_s=4.0, user_gesture=True)
                                if not navigated:
                                    await _send_cdp(ws, "Runtime.evaluate", {"expression": _restore_script(resume), "userGesture": True},
                                                    req_id=97, timeout_s=0.5)
                                log.info("♻️ [CDP_REFRESH] Uygulama sayfayı kendisi yeniden yükledi — video (%s sn) ve kaydırma geri konuyor",
                                         resume.get("t"))

                    # (A page that keeps sizes it measured at the OLD width is not judged here: the symptom shows a moment after the
                    # change and must be looked for more than once — the tab watcher does that over its own session and reloads the
                    # page to where the user was, see BrowserTabAutoAttachWatcher / _narrowed_verdict. One place decides, not two.)

                # 4. Scale factor 1.0 on the background tabs: best effort, in parallel, under one overall budget — a frozen tab
                # must never hold the caller (a handoff, under the window lifecycle lock) for seconds.
                background = [
                    page for page in pages
                    if moved and page.get("id") != target_page.get("id") and page.get("webSocketDebuggerUrl")
                ]
                await _reset_scale_on_background_tabs(port, background)

                if answered:
                    log.info("⚡ [CDP_REFRESH] Aktif sekme (%s) yerinde yenilendi", host_only(target_page.get("url", "")))
                else:   # still True: the script is on its way, and a False here makes the handoff restart the browser
                    log.info("[CDP_REFRESH] Aktif sekme (%s) dürtmeye yanıt vermedi", host_only(target_page.get("url", "")))
                return True
        except Exception as exc:
            log.debug("[CDP_REFRESH] In-place layout dürtmesi atlandı/hata: %s", exc)
            return False


async def _capture_scroll_over(ws: Any) -> dict[str, Any] | None:
    """Where the page scrolls right now (window AND inner containers), asked over an open tab socket. None: nothing worth putting back."""
    with contextlib.suppress(Exception):
        js = ("(() => {" + _SCROLL_LIB_JS
              + "return JSON.stringify({ y: window.scrollY, url: location.href, c: odxCapture(), l: odxLocator(), vw: innerWidth });})()")
        res = await _send_cdp(ws, "Runtime.evaluate", {"expression": js}, req_id=30, timeout_s=0.8)
        state = _json_value(res)
        if isinstance(state, dict) and (state.get("c") or state.get("y")):
            return state
    return None


# When a page WE reloaded or navigated gets what it showed back: its DOM is there (DOMContentLoaded), not every picture and script (the load
# event — 1-1.5 s later on a heavy page, measured on YouTube 2026-11-10). The restore waits for what it needs itself (named places, pictures,
# the player). Safe only because nothing else writes the scroll at the load event: a navigation is a new history entry (nothing to restore),
# a reload has the browser's own restoration held off first (`_HOLD_SCROLL_RESTORATION_JS`).
_DOCUMENT_READY_EVENT = "Page.domContentEventFired"


def _main_frame_navigated(msg: dict[str, Any]) -> bool:
    """A tab's main frame now holds a NEW document (frames inside it report a parent). Only after it does a document-ready event belong to
    the document a reload or navigation asked for — not to the one still loading when it was sent."""
    return msg.get("method") == "Page.frameNavigated" and not ((msg.get("params") or {}).get("frame") or {}).get("parentId")


async def _restore_after_load(ws: Any, state: dict[str, Any], *, timeout_s: float = 5.0, user_gesture: bool = False) -> None:
    """The reload / navigation was sent over ``ws`` (Page domain enabled; a reload with the browser's own restoration held off and its
    setting in ``state["sr"]``): once its document is ready, the scroll goes back — the same single-writer restore the tab watcher uses.
    ``user_gesture``: the restore may start a video (the page was loaded by us, nobody touched it). Never raises."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    committed = False
    with contextlib.suppress(Exception):
        while loop.time() < deadline:
            msg = json.loads(await asyncio.wait_for(ws.recv(), max(0.05, deadline - loop.time())))
            if _main_frame_navigated(msg):
                committed = True
            elif committed and msg.get("method") == _DOCUMENT_READY_EVENT:
                params: dict[str, Any] = {"expression": _restore_script(state)}
                if user_gesture:
                    params["userGesture"] = True
                await _send_cdp(ws, "Runtime.evaluate", params, req_id=33, timeout_s=0.5)
                return


async def active_page_url(adb: "Adb", serial: str, socket_name: str, *, timeout_s: float = 2.0) -> str | None:
    """The address of the tab in front, READ ONLY (the list DevTools publishes over HTTP, then the visible one among its pages): nothing
    is evaluated in the page, reloaded or changed. None when no http(s) tab answered. Never raises; the port forward is removed
    unconditionally. "Open this page on the PC" asks this of browsers whose app does not name its page to the system assistant."""
    async with _get_cdp_lock(serial):
        try:
            async with open_cdp_session(adb, serial, socket_name, timeout_s=timeout_s) as port:
                pages = await _web_pages(port)
                if not pages:
                    return None
                url = (await _find_active_page_target(port, pages, timeout_s=0.4)).get("url")
                return url if isinstance(url, str) and url else None
        except Exception as exc:  # noqa: BLE001
            log.debug("[CDP_URL] Aktif sekme adresi okunamadı: %s", exc)
            return None


async def soft_reload_active_tab(
    adb: "Adb",
    serial: str,
    socket_name: str,
    *,
    timeout_s: float = 2.5,
) -> dict[str, Any] | None:
    """The USER's "reload this page": a normal reload (``Page.reload``, HTTP cache honoured — not a hard reload) of the
    foreground tab, so the page lays itself out again under the window's CURRENT size and density.

    This is deliberately NOT part of any automatic path: the in-place nudge above runs once per handoff, but a reload
    after every resize would reload a page the user is reading (lost form input, restarted media, one more render on the
    phone's CPU per resize). It is a button the user presses when a page came out wrong after a resize.

    Returns ``{"title", "url"}`` of the tab that was reloaded, None when there was nothing to reload or the tab never
    answered. Never raises; the port forward is removed unconditionally."""
    async with _get_cdp_lock(serial):
        try:
            async with open_cdp_session(adb, serial, socket_name, timeout_s=timeout_s) as port:
                pages = await _web_pages(port)
                if not pages:
                    return None
                target = await _find_active_page_target(port, pages, timeout_s=0.4)
                ws_raw = target.get("webSocketDebuggerUrl")
                if not ws_raw:
                    return None
                ws_url = _local_ws(ws_raw, port)
                async with websockets.connect(ws_url, open_timeout=_TAB_OPEN_TIMEOUT_S, close_timeout=0.3) as ws:
                    # A reload sends a page back to where its app starts (a chat to its newest message): where it scrolled is read first
                    # and, once the page has loaded, put back.
                    scroll = await _capture_scroll_over(ws)
                    if scroll:
                        with contextlib.suppress(Exception):
                            await _send_cdp(ws, "Page.enable", req_id=29, timeout_s=0.3)
                            # the browser's own restoration of the reload would land at the load event, over ours: held off, given back after
                            held = await _send_cdp(ws, "Runtime.evaluate", {"expression": _HOLD_SCROLL_RESTORATION_JS, "returnByValue": True},
                                                   req_id=28, timeout_s=0.3)
                            scroll["sr"] = _value(held)
                    res = await _send_cdp(ws, "Page.reload", {"ignoreCache": False}, req_id=31, timeout_s=1.0)
                    if scroll and res and "error" not in res:
                        await _restore_after_load(ws, scroll)
                if not res or "error" in res:
                    log.debug("[CDP_RELOAD] Page.reload reddedildi/yanıtsız: %s", res)
                    return None
                log.info("🔄 [CDP_RELOAD] Aktif sekme yumuşak yenilendi (%s)", host_only(target.get("url", "")))
                return {"title": target.get("title", ""), "url": target.get("url", "")}
        except Exception as exc:
            log.debug("[CDP_RELOAD] Yumuşak yenileme atlandı/hata: %s", exc)
            return None


async def _reset_scale_on_tab(port: int, page: dict[str, Any], gate: asyncio.Semaphore) -> None:
    ws_url = _local_ws(page["webSocketDebuggerUrl"], port)
    async with gate:
        try:
            async with websockets.connect(ws_url, open_timeout=_TAB_OPEN_TIMEOUT_S, close_timeout=0.1) as ws:
                await _send_cdp(ws, "Emulation.setPageScaleFactor", {"pageScaleFactor": 1.0}, req_id=98, timeout_s=0.2)
                await _send_cdp(ws, "Emulation.resetPageScaleFactor", req_id=99, timeout_s=0.2)
        except Exception:
            pass


async def _reset_scale_on_background_tabs(port: int, pages: list[dict[str, Any]]) -> None:
    if not pages:
        return
    gate = asyncio.Semaphore(_BACKGROUND_TABS_PARALLEL)
    jobs = [asyncio.ensure_future(_reset_scale_on_tab(port, page, gate)) for page in pages]
    try:
        await asyncio.wait(jobs, timeout=_BACKGROUND_TABS_BUDGET_S)
    finally:
        for job in jobs:
            if not job.done():
                job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
