"""Judgements about a page: is the other identity served another page, is it still sized for the old width."""
from __future__ import annotations

import time
from urllib.parse import parse_qsl, urlsplit
from typing import TYPE_CHECKING, Any



if TYPE_CHECKING:
    pass
from .common import (
    _STRUCT_DIFF_THRESHOLD,
    _TEXT_DIFF_THRESHOLD,
    _RESOURCE_DIFF_THRESHOLD,
    _SIZE_DIFF_THRESHOLD,
    _OVERFLOW_PX,
    _layout_fits,
    _MOBILE_HOSTS,
)


def _variants_differ(a: Any, b: Any) -> tuple[bool | None, str]:
    """Do two fingerprints (``odxFingerprint``: the same address fetched under two user agents) describe different pages?
    True: they differ (reload is needed); False: the same page; None: cannot tell (reload). ``Vary: User-Agent`` alone says nothing —
    claude.ai sends it and serves one page (measured: 0.22% apart, a bot-detection script) — so the structure is compared."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return None, "ölçüm yok"
    ma, mb = a.get("m"), b.get("m")
    if isinstance(ma, bool) and isinstance(mb, bool) and ma == mb:
        # Both went out under the same identity (the old override was already gone, or the new one not yet on): they are the same page
        # by construction — the "0.0%" the measurement once read in one direction only. Nothing was measured.
        return None, "iki ölçüm de aynı kimlikle alındı"
    if a.get("s") != 200 or b.get("s") != 200:
        return None, f"yanıt kodu {a.get('s')}/{b.get('s')}"
    if a.get("h") != b.get("h") or a.get("u") != b.get("u"):
        return True, f"farklı adrese yönlendi ({a.get('h')}{a.get('u')} -> {b.get('h')}{b.get('u')})"
    if a.get("vp") != b.get("vp"):
        return True, "viewport etiketi farklı"
    structure = _histogram_distance(a.get("tags"), b.get("tags"))
    if structure is None:
        return None, "gövde okunamadı"
    words = _histogram_distance(a.get("words"), b.get("words"))        # absent on either side: not compared
    resources = _set_distance(a.get("res"), b.get("res"))              # absent / too few: not compared
    na, nb = a.get("n") or 0, b.get("n") or 0
    size = abs(na - nb) / max(na, nb, 1)
    summary = (f"yapı farkı %{structure * 100:.1f}, metin farkı %{(words or 0) * 100:.1f}, kaynak farkı %{(resources or 0) * 100:.1f}, "
               f"boyut farkı %{size * 100:.1f}")
    if (structure >= _STRUCT_DIFF_THRESHOLD or (words or 0) >= _TEXT_DIFF_THRESHOLD
            or (resources or 0) >= _RESOURCE_DIFF_THRESHOLD or size >= _SIZE_DIFF_THRESHOLD):
        return True, summary
    return False, summary


def _histogram_distance(a: Any, b: Any) -> float | None:
    """Share of two count histograms that differs (0 = identical, 1 = nothing in common); None when there is nothing to compare."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return None
    names = set(a) | set(b)
    total = sum(max(_count(a.get(k)), _count(b.get(k))) for k in names)
    if not total:
        return None
    return sum(abs(_count(a.get(k)) - _count(b.get(k))) for k in names) / total


def _set_distance(a: Any, b: Any) -> float | None:
    """Share of two address lists that is not in both (0 = the same set); None when there are too few addresses to say anything."""
    if not isinstance(a, list) or not isinstance(b, list):
        return None
    left, right = {x for x in a if isinstance(x, str)}, {x for x in b if isinstance(x, str)}
    union = left | right
    if len(union) < 3:
        return None
    return 1 - len(left & right) / len(union)


def _count(value: Any) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


# Whether a site serves another page to the other identity is a property of the SITE, not of the visit: GitHub's viewport tag differs on
# every handoff, a responsive reader is the same page on every handoff — and each handoff measured it again, two page fetches (1.3-2.9 s
# of a 7 s handoff, measured 2026-11-10). A measured answer is kept per site and direction. A stored "differs" only reloads (what anything
# uncertain does anyway); a stored "same" still has the page's LAYOUT checked on every visit, and the page is measured again behind the
# decision, so an answer that went stale is corrected in the same handoff (see the watcher's "recheck").
_VARIANTS_TTL_S = 24 * 3600.0
_site_variants: dict[tuple[str, bool], tuple[bool, str, float]] = {}


def _known_variants(url: str, want_mobile: bool) -> tuple[bool, str] | None:
    """What was measured on this site for this direction (differs, why), or None: never measured, or measured too long ago."""
    site = _site_key(url)
    hit = _site_variants.get((site, want_mobile)) if site else None
    if hit is None:
        return None
    differs, why, at = hit
    if time.monotonic() - at > _VARIANTS_TTL_S:
        _site_variants.pop((site, want_mobile), None)
        return None
    return differs, why


def _learn_variants(url: str, want_mobile: bool, differs: bool | None, why: str) -> None:
    """Keeps a real measurement (two fingerprints under two identities compared); "cannot tell" is never kept."""
    site = _site_key(url)
    if differs is None or not site or not url.startswith(("http://", "https://")):
        return
    _site_variants[(site, want_mobile)] = (differs, why, time.monotonic())


def _measured_variants(state_fp: Any, probe: Any) -> tuple[bool | None, str]:
    """Do the page's two fetches differ? The BEFORE one is the capture's when the capture started it (``probe["base"]``, taken under the
    identity the page was loaded with), else the one the tab's state answer fetched (``state_fp``)."""
    if not isinstance(probe, dict):
        return None, "ölçüm yanıtı yok"
    if probe.get("err") and not isinstance(probe.get("fp"), dict):
        return None, f"ölçüm alınamadı ({probe['err']})"
    baseline = probe.get("base") if isinstance(probe.get("base"), dict) else state_fp
    return _variants_differ(baseline, probe.get("fp"))


def _probe_verdict(baseline: Any, probe: Any, *, check_layout: bool, known: tuple[bool, str] | None = None) -> tuple[bool, str]:
    """The measurement taken after the user agent changed against the one before it. True: reload (different page, a page that does not
    fit the viewport, or anything that could not be measured); False: the reload would change nothing. ``known``: the site's stored
    answer (`_known_variants`) — then the probe carries the layout only and the fetches are not compared."""
    if not isinstance(probe, dict):
        return True, "ölçüm yanıtı yok"
    if known is not None:
        if not isinstance(probe.get("lay"), dict):
            return True, f"ölçüm alınamadı ({probe.get('err') or 'yerleşim okunamadı'})"
        differs, why = known[0], f"önbellek: {known[1]}"
    else:
        differs, why = _measured_variants(baseline, probe)
    if differs is None or differs:
        return True, why
    lay = probe.get("lay") or {}
    inner, scroll = lay.get("iw"), lay.get("sw")
    # The same HTML is not the same page: a document keeps the viewport it was loaded with (see _FIT_JS), on the phone and in a window alike.
    if _layout_fits(inner, lay.get("scr")) is False:
        return True, f"sayfa ekrandan geniş yerleşiyor ({inner:.0f} > {lay.get('scr'):.0f} css px)"
    if check_layout and isinstance(inner, (int, float)) and isinstance(scroll, (int, float)) and scroll > inner + _OVERFLOW_PX:
        return True, f"yatay taşma ({scroll:.0f} > {inner:.0f})"
    return False, why


# A page that sized itself in script at ITS load width keeps those sizes when the window is another width: a reader that put
# `min-height: 750px` on every page while the window was 800 px wide leaves ~400 px gaps between its images at the phone's 380 px. The
# in-place nudge (a `resize` event) cannot make such a page measure again; a reload can. Only when the width really changed and the page
# shows the symptom — a responsive site that handles the resize itself is never reloaded for it.
_WIDTH_RELOAD_RATIO = 1.3
_NARROWER = 0.98              # a width at most this share of the old one counts as narrower (not a rounding of the same width)
_NARROW_LOOKS = 2             # a small gap must be seen this many looks in a row (a page that is still adjusting itself is not stale)
_ALIKE = 0.03                 # two boxes "filled alike": their filled shares this close (see _narrowed_verdict)


def _width_reload_verdict(before_vw: Any, now_vw: Any, check: Any) -> str | None:
    """Why a page whose window changed width must be reloaded (a short reason for the log), or None. ``check``: what ``_STALE_LAYOUT_JS`` read.
    The coarse rule: a big change of width and a symptom nobody could take for design (a box a third empty, an element off the screen)."""
    nums = (before_vw, now_vw)
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 for v in nums):
        return None
    if max(before_vw / now_vw, now_vw / before_vw) < _WIDTH_RELOAD_RATIO or not isinstance(check, dict):
        return None
    gaps, over = int(check.get("gaps") or 0), int(check.get("over") or 0)
    if gaps:
        return f"{gaps} kutuda sabit yükseklik içeriğe uymuyor (genişlik {before_vw:.0f} → {now_vw:.0f})"
    if over:
        return f"{over} öğe sabit pikselle ekrandan taşıyor (genişlik {before_vw:.0f} → {now_vw:.0f})"
    return None


def _fills(check: Any) -> list[float]:
    values = check.get("slack") if isinstance(check, dict) else None
    return [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool)] if isinstance(values, list) else []


def _narrowed_verdict(before_vw: Any, now_vw: Any, check: Any, before_check: Any) -> str | None:
    """The fine rule, for what the coarse one cannot see: a gap of 70 or 300 px under a picture after a modest change of width.

    Measured on the phone (2026-11-10, a manga reader): each page box keeps the tallest height it ever measured as an inline `min-height`
    (its script only lets the value grow), the picture inside is drawn again for the new width — so after the window got NARROWER every
    page drawn near the reader's place has a strip of nothing under it, old height minus new: 102 px going from 380 to 325 css px. Only
    pages near the place are drawn, so only they show it; nothing on the page ever takes the height back, a reload does.

    That is a gap a page may also have by design, so it counts only against the same read taken BEFORE the change (``before_check``): the
    width got narrower, MORE boxes are unfilled than were, and each of the new ones is filled about as far as the narrowing explains (content
    scales with the width; a box emptier than that is something else). Widening never leaves this trace — content grows past a minimum."""
    nums = (before_vw, now_vw)
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 for v in nums):
        return None
    if now_vw > before_vw * _NARROWER or not isinstance(check, dict) or not isinstance(before_check, dict):
        return None
    scale = now_vw / before_vw
    unfilled = sorted(f for f in _fills(check) if f >= scale * 0.9)
    new = len(unfilled) - len(_fills(before_check))
    # Boxes of one kind shrink by ONE ratio (every page of a reader is drawn for the same new width): at least two new ones filled alike.
    # A single box, or boxes all filled differently, is a page that lays itself out another way at the new width (measured 2026-11-10: a
    # home page's mobile layout has one px-sized box its desktop layout has not — it was reloaded for nothing).
    alike = max((sum(1 for g in unfilled if abs(g - f) <= _ALIKE) for f in unfilled), default=0)
    if new >= 2 and alike >= 2:
        return f"{new} kutu eski genişliğin yüksekliğinde kaldı, içeriği kısaldı (genişlik {before_vw:.0f} → {now_vw:.0f})"
    over = int(check.get("over") or 0) - int(before_check.get("over") or 0)
    if over > 0:
        return f"{over} öğe sabit pikselle ekrandan taşıyor (genişlik {before_vw:.0f} → {now_vw:.0f})"
    return None


def _same_page(a: str, b: str) -> bool:
    """The same document address apart from the host variant (m. / www.) and the start-time parameters: path and the video id (``v``)."""
    pa, pb = urlsplit(a), urlsplit(b)
    return pa.path == pb.path and dict(parse_qsl(pa.query)).get("v") == dict(parse_qsl(pb.query)).get("v")


def _site_key(url: str) -> str:
    """The site an address belongs to, host variants (www. / m. / mobile. / touch.) folded together."""
    host = (urlsplit(url).hostname or "").lower()
    for prefix in _MOBILE_HOSTS + ("www.",):
        if host.startswith(prefix):
            return host[len(prefix):]
    return host


def _landed_on_stale_page(saved_url: str, landed_url: str) -> bool:
    """The browser rebuilt the tab (the app recreates its activity on a density change) from an OLDER address than the one the user was on.
    Measured on Samsung Internet (2026-10-26): on a site that moves between pages without a page load (YouTube: home -> a video, a video -> the
    next) the address read from the live page was right (``saved_url``) but the tab came back on the address of its last real load
    (``landed_url``) — the home page, the previous video.

    True only when both are web addresses of the SAME site and not the same page (path / video id differ). A different site is never "put back":
    the tab in front may then be another tab, and a page is never overwritten on a guess. Nothing here is site specific."""
    a, b = urlsplit(saved_url), urlsplit(landed_url)
    if a.scheme not in ("http", "https") or b.scheme not in ("http", "https"):
        return False
    if not a.hostname or _site_key(saved_url) != _site_key(landed_url):
        return False
    return not _same_page(saved_url, landed_url)
