"""Constants, the logger and the watcher registry's shared state (read by several modules of the package)."""
from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .watcher import BrowserTabAutoAttachWatcher

log = logging.getLogger("app.windows.cdp_refresh")

# One browser tab may never answer (frozen / discarded renderer): every tab-level websocket gets a short open timeout
# (websockets' default is 10 s) and background work an overall budget, so the in-place refresh stays bounded.
_TAB_OPEN_TIMEOUT_S = 0.4
_BACKGROUND_TABS_BUDGET_S = 1.0
_BACKGROUND_TABS_PARALLEL = 4

# A tab loaded as the other site (a desktop-site tab carried to the phone, a mobile tab carried into a window) is reloaded — unless
# the page itself shows that a reload would change nothing: the same address fetched under the old and under the new user agent
# comes back as the same page (see _variants_differ), and the layout fits the new viewport. Anything uncertain reloads (a wrong page is
# worse than a redundant reload). False: every such tab is reloaded, as before the measurement existed.
_SKIP_REDUNDANT_RELOAD = True
_PROBE_TIMEOUT_S = 2.0        # no answer to the measurement in this time: reload (the handoff waits 4 s for the watcher to settle)
# Calibrated on ~25 real sites (2026-10-21, same UA twice = noise, mobile vs desktop UA = signal): big responsive sites (github, bbc, cnn, reddit,
# mdn) serve the SAME page whatever the identity; real variants (trendyol, hepsiburada, twitch, linkedin, youtube, wikipedia) differ in tags,
# in the list of loaded scripts / styles (noise there: 0%) and in text. A wrong "same" shows the wrong site, a wrong "differs" is one reload —
# so the thresholds sit just above the measured noise.
_STRUCT_DIFF_THRESHOLD = 0.015    # share of tags that differ between the two fetches (noise <= 0.2%)
_TEXT_DIFF_THRESHOLD = 0.03       # share of visible words that differ (scripts / styles / comments removed; noise <= 2.6% outside YouTube)
_RESOURCE_DIFF_THRESHOLD = 0.05   # share of loaded script / stylesheet addresses (query removed) that differ (noise 0%)
_SIZE_DIFF_THRESHOLD = 0.15       # relative difference in response size
_OVERFLOW_PX = 8              # horizontal overflow (scrollWidth - innerWidth) that counts as "does not fit the phone"
_RESUME_WINDOW_S = 25.0       # a tab re-created this soon after a watcher started is the app's rebuild of the page the user was on
_FRESH_LOAD_MS = 8000        # a document younger than this was just (re)loaded: its own restore owns the scroll
_FRONT_WAIT_MS = 1500         # how long a hidden tab may wait to become visible: the app comes up on a window a second or so after its task moved

# Chrome shows a desktop-mode tab (`mobile: false`) at 120% (its desktop-site zoom on a large screen): dpr 1.2 x the override and a layout
# 1.2 x narrower. Measured on the phone (Chrome 155, 2026-11-04, a 1824 px DeX window at 182 dpi): a cold-started Chrome with NO override
# lays the page out 1336 css px wide at dpr 1.365; with the override divided by 1.2 the dpr read 1.1375 but the layout stayed 1336 px. So the
# division only lowered the resolution the page was drawn at (blurrier text, same size) — it is not done: the override is the window's real
# density and the zoom is Chrome's own, exactly as after a cold start.

# Stamped into every document a watcher's session sees being created: the identity (mobile / desktop site) it was LOADED with. The user agent
# a page reports later says what the browser would send NOW — after the other watcher's override is gone it is the process's own, not what the
# document was built for (measured: a mobile Wikipedia page brought back into DeX read `mobile: false` and was kept, drawn at 0.58 zoom).
_LOADED_AS_JS = (
    "try{Object.defineProperty(window,'__odxLoadedAs',{value:(navigator.userAgentData?navigator.userAgentData.mobile:"
    "/Mobi/.test(navigator.userAgent))?'mobile':'desktop',configurable:true});}catch(e){}"
)

# A document keeps the viewport it was LOADED with: a desktop page kept on the phone stays 972 css px wide on a 380 px screen, a mobile page
# kept in a DeX window lays out 2302 px wide and is shown zoomed out to 0.58 (both measured 2026-11-04, Chrome 155) — whatever identity and
# scale it is given afterwards, until it is reloaded. Its layout viewport is then WIDER than the screen; in its right place it never is
# (phone: = the screen; DeX: the screen / Chrome's 1.2 zoom). That is the check that decides, not what the page says it is.
_FIT_SLACK = 1.05
_FIT_JS = (
    "(async()=>{const ok=()=>innerWidth<=screen.width*" + str(_FIT_SLACK) + "+1;"
    "for(let i=0;i<8&&!ok();i++)await new Promise(r=>setTimeout(r,150));"     # a new scale reaches the layout a frame or two late
    "return JSON.stringify({iw:innerWidth,sw:screen.width,ok:ok()});})()"
)
_STALE_LOOKS = 6             # how many times a kept page is looked at for boxes still sized for the old width ...
_STALE_LOOK_EVERY_S = 0.5    # ... and how far apart (the first 0.7 s after the move, the last ~3.2 s)
_RECONNECT_BACKOFF_S = (1.0, 2.0, 4.0, 8.0, 15.0, 30.0)   # a watcher that lost its connection (adb link drop, the browser restarted) retries like this ...
_RECONNECT_GIVE_UP_S = 600.0  # ... and stops trying when it has been out of reach this long (the browser is gone for good)
_FIT_TIMEOUT_S = 2.5          # no answer to the fit check in this time: the tab is left as it is (a frozen tab must not hold a handoff)
_WATCHER_CLOSE_TIMEOUT_S = 0.3   # how long a stopped watcher waits for its socket to close (see BrowserTabAutoAttachWatcher._run)


def _layout_fits(inner: Any, screen: Any) -> bool | None:
    """Whether a page's layout viewport (`innerWidth`) is no wider than its screen. None: not measurable."""
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 for v in (inner, screen)):
        return None
    return inner <= screen * _FIT_SLACK + 1

_MOBILE_HOSTS = ("m.", "mobile.", "touch.")


_active_watchers: dict[str, BrowserTabAutoAttachWatcher] = {}
_closing_watchers: dict[str, asyncio.Task] = {}      # key -> the task of a watcher that was stopped and may still be clearing its overrides
_HANDOVER_WAIT_S = 1.5        # how long a new watcher waits for the previous one to close (it clears and closes in ~0.2 s)
