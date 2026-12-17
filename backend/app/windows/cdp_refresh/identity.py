"""User agents and client hints of the two identities, and addresses / state rewritten for a reload."""
from __future__ import annotations

import contextlib
import re
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from typing import TYPE_CHECKING, Any


from ..cdp_locator import clean_locator

if TYPE_CHECKING:
    from ...device.adb import Adb


def _brand_lists(full: str) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    """The brand lists a real Chrome reports: its two brands AND the "not a brand" entry every Chrome adds (a list without it is how a
    hand-made client-hints object gives itself away). Returns (brands with major versions, fullVersionList)."""
    major = full.split(".", 1)[0]
    grease = ("Not(A:Brand", "24", "24.0.0.0")
    brands = [{"brand": grease[0], "version": grease[1]}, {"brand": "Chromium", "version": major}, {"brand": "Google Chrome", "version": major}]
    full_list = [{"brand": grease[0], "version": grease[2]}, {"brand": "Chromium", "version": full}, {"brand": "Google Chrome", "version": full}]
    return brands, full_list


def _mobile_ua_metadata(browser: str, model: str = "", android: str = "") -> dict[str, Any]:
    """Client-hints metadata for the phone's own mobile user agent (``browser``: "Chrome/155.0.8059.39"). ``model`` / ``android``: the phone's real
    model and Android release (``getprop``), which a real Chrome reports as ``model`` / ``platformVersion`` — empty values next to a cross-origin
    frame that reports the real ones are what a bot check reads as a tampered browser."""
    full = browser.split("/", 1)[-1]
    brands, full_list = _brand_lists(full)
    version = android if android.count(".") >= 2 else (f"{android}.0.0" if android else "")
    return {
        "brands": brands, "fullVersionList": full_list, "fullVersion": full, "platform": "Android", "platformVersion": version,
        "architecture": "", "bitness": "", "model": model, "mobile": True, "wow64": False,
    }


def _desktop_ua(browser: str) -> dict[str, Any]:
    """The user agent + client hints Chrome sends for "Desktop site" (``browser``: "Chrome/155.0.8059.39")."""
    full = browser.split("/", 1)[-1]
    major = full.split(".", 1)[0]
    brands, full_list = _brand_lists(full)
    return {
        "userAgent": f"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36",
        "platform": "Linux x86_64",   # navigator.platform: left alone it would say "Linux armv81" next to an x86_64 user agent
        "userAgentMetadata": {
            "brands": brands, "fullVersionList": full_list, "fullVersion": full, "platform": "Linux", "platformVersion": "6.5.0",
            "architecture": "x86", "bitness": "64", "model": "", "mobile": False, "wow64": False,
        },
    }


_device_identity_cache: dict[str, tuple[str, str]] = {}


async def _device_identity(adb: "Adb", serial: str) -> tuple[str, str]:
    """(model, Android release) of the phone — what its Chrome reports in client hints. Asked once per phone; ("", "") when unreadable."""
    if serial in _device_identity_cache:
        return _device_identity_cache[serial]
    model = release = ""
    with contextlib.suppress(Exception):
        out = await adb.shell("getprop ro.product.model; getprop ro.build.version.release", serial=serial, timeout_s=1.5)
        lines = [ln.strip() for ln in str(out or "").splitlines() if ln.strip()]
        if len(lines) >= 2:
            model, release = lines[0], lines[1]
            _device_identity_cache[serial] = (model, release)
    return model, release



def _mobile_site_url(url: str) -> str | None:
    """The address a tab must be sent to so a MOBILE user agent gets the mobile site, or None when a plain reload does it.
    A site's own "desktop" flag in the address (YouTube: ``app=desktop``, which Chrome's Desktop-site menu leaves there) wins over the
    user agent: reloading it keeps the desktop layout, which is the half-desktop page the phone showed."""
    parts = urlsplit(url)
    query = parse_qsl(parts.query, keep_blank_values=True)
    kept = [(k, v) for k, v in query if not (k == "app" and v == "desktop")]
    if len(kept) == len(query):
        return None
    return urlunsplit(parts._replace(query=urlencode(kept)))


_TIME_PARAMS = ("t", "start", "time_continue")


def _retime_url(url: str, seconds: Any) -> str | None:
    """The address with its start-time parameter (YouTube's ``t=21s``, also ``start=`` / ``time_continue=``) set to ``seconds``, so the
    site itself starts at the second the video was at. None: the address has no such parameter, the second is unknown, or it already is that.
    Left alone, a reload starts the video at the address' OLD second (measured: our restore put it at 62 s, YouTube sent it back to 21 s)."""
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or seconds < 0:
        return None
    parts = urlsplit(url)
    whole = int(seconds)
    changed = False
    query: list[tuple[str, str]] = []
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if key in _TIME_PARAMS:
            new = f"{whole}s" if re.search(r"[hms]", value) else str(whole)
            changed = changed or new != value
            value = new
        query.append((key, value))
    return urlunsplit(parts._replace(query=urlencode(query))) if changed else None


def _resume_state(saved: dict[str, Any] | None) -> dict[str, Any] | None:
    """What ``capture_browser_scroll_state`` read BEFORE the density change, as the state ``_restore_script`` puts back. A playing video
    has moved on since the capture, so its second is advanced by the time that passed. None: nothing was captured."""
    if not isinstance(saved, dict) or not saved.get("url"):
        return None
    t = saved.get("t")
    stamp = saved.get("captured_at")
    if isinstance(t, (int, float)) and not isinstance(t, bool) and saved.get("playing") is True and isinstance(stamp, (int, float)):
        t = t + max(0.0, time.time() - stamp)
    containers = saved.get("containers")
    return {"t": t, "playing": saved.get("playing"), "y": saved.get("scrollY"), "url": saved["url"],
            "c": containers if isinstance(containers, list) else [], "l": clean_locator(saved.get("locator")), "vw": saved.get("vw"),
            # what a reload must not cost (text typed in, something playing) and the px-sized boxes as they were at the old width
            "dirty": bool(saved.get("dirty")), "media": bool(saved.get("hasMedia")), "stale": saved.get("stale")}
