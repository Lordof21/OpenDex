"""In-place web layout & tab management for Chromium-based browsers, over the Chrome DevTools Protocol.

Keeps what the user was doing (video, form input, scroll position) when a browser changes screen, size or density.

  client.py             DevTools socket: port forward, commands, finding the tab in front
  scripts.py            the JavaScript that runs inside the page
  variants.py           is it another page for the other identity / still sized for the old width
  identity.py           user agents, client hints, addresses rewritten for a reload
  tab_ops.py            one-shot: capture place, nudge layout, soft reload
  watcher.py            the long-lived tab watcher (connect, reconnect)
  session.py            message loop of one watcher connection
  session_base.py       its state and basic moves
  session_decisions.py  reload or keep: checks and timers
  registry.py           watcher per browser, window size classes
  common.py             constants, logger, shared state
"""
from .watcher import BrowserTabAutoAttachWatcher
from .tab_ops import active_page_url, capture_browser_scroll_state, refresh_browser_layout_inplace, soft_reload_active_tab
from .registry import (
    capture_window_place,
    get_browser_auto_attach_watcher,
    has_window_place,
    land_window_watcher_on_phone,
    release_all_browser_watchers,
    settle_window_place,
    start_browser_auto_attach_watcher,
    start_window_watcher,
    stop_browser_auto_attach_watcher,
    update_window_place,
    window_place,
)
from .client import get_json, open_cdp_session

__all__ = [
    "BrowserTabAutoAttachWatcher",
    "capture_browser_scroll_state",
    "capture_window_place",
    "get_browser_auto_attach_watcher",
    "get_json",
    "has_window_place",
    "land_window_watcher_on_phone",
    "open_cdp_session",
    "refresh_browser_layout_inplace",
    "release_all_browser_watchers",
    "settle_window_place",
    "active_page_url",
    "soft_reload_active_tab",
    "start_browser_auto_attach_watcher",
    "start_window_watcher",
    "stop_browser_auto_attach_watcher",
    "update_window_place",
    "window_place",
]
