"""The JavaScript that runs inside the page: scroll capture / restore, fingerprints, the layout nudge."""
from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any


from ..cdp_locator import LOCATOR_JS, clean_locator

if TYPE_CHECKING:
    pass
from .common import (
    _FRESH_LOAD_MS,
    _FIT_SLACK,
)


# Page-side helpers shared by every script below (an expression prefix: plain `const`s, no braces to escape here). Where a page
# SCROLLS: many apps (chat UIs, mail, feeds) scroll an inner container and leave `window` at 0 — `window.scrollY` alone saves nothing for
# them, and a reload then lands where the container itself starts (measured on claude.ai: 30% -> bottom). So the biggest scrollable
# containers are captured by their position as a RATIO (it survives a different viewport and a re-rendered list) and put back by it.
_PAGE_HELPERS_JS = r"""
const odxPath = (el) => {
  const parts = [];
  for (let n = el, d = 0; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement, d++) {
    if (d > 12) return null;
    if (n.id && !/\d{4,}/.test(n.id)) { parts.unshift(n.tagName.toLowerCase() + '#' + CSS.escape(n.id)); break; }
    let nth = 1;
    for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === n.tagName) nth++;
    parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + nth + ')');
  }
  return parts.join(' > ');
};
const odxByPath = (p) => {
  try { const el = document.querySelector(p); return el && el.scrollHeight > el.clientHeight ? el : null; } catch (e) { return null; }
};
const odxScrollers = () => {
  const found = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.nextNode(), i = 0; el && i < 30000; el = walker.nextNode(), i++) {
    if (el === document.body || el.clientHeight <= 80 || el.scrollHeight <= el.clientHeight + 40) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') found.push(el);
  }
  found.sort((a, b) => b.scrollHeight - a.scrollHeight);
  return found.slice(0, 3);
};
const odxCapture = () => odxScrollers().map((el) => ({
  p: odxPath(el), r: +(el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)).toFixed(4),
  t: Math.round(el.scrollTop), h: el.scrollHeight, c: el.clientHeight,
}));
"""

_PAGE_RESTORE_JS = r"""
// Text typed into the page (a reload would lose it): a field with a value, or an editable area with text.
const odxTyped = () => Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, [contenteditable=""], [contenteditable="true"]')).some((el) => (el.value !== undefined ? String(el.value).length > 0 : (el.textContent || '').length > 0));
const odxApplyOnce = (saved) => {
  const list = (saved && saved.c) || [];
  const sc = odxScrollers();
  let applied = 0;
  list.forEach((s, i) => {
    const el = (s.p && odxByPath(s.p)) || sc[i];
    if (!el) return;
    const range = el.scrollHeight - el.clientHeight;
    if (range < 40) return;
    el.scrollTo({ top: s.r * range, behavior: 'instant' });   // a plain `scrollTop =` would crawl on a container that asks for smooth scrolling
    applied++;
  });
  return applied;
};
// A page of pictures (a manga chapter is a column of them) has no height where a picture has not arrived: placing the page then puts it where
// the content WAS, and every picture that lands pushes it away again — the reader watches it jump. So the first placement waits until no
// picture is loading and the document height has been still for a moment, at most `capMs`; the loop that follows only catches stragglers.
const odxPictureHeavy = (saved) => document.images.length >= 4 || !!(saved.l && (saved.l.probes || []).some((p) => p.i));
const odxWaitForPictures = async (capMs, touched) => {
  const t0 = performance.now();
  let still = 0, lastHeight = -1;
  while (performance.now() - t0 < capMs && !touched()) {
    const loading = [...document.images].some((im) => !im.complete && (im.currentSrc || im.getAttribute('src')));
    const height = document.documentElement.scrollHeight;
    still = (!loading && height === lastHeight) ? still + 50 : 0;
    lastHeight = height;
    if (still >= 150) return 'settled';
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'cap';
};
const odxRestoreAll = async (saved) => {
  const want = (saved.c || []).length;
  let touched = false;
  const stop = () => { touched = true; };
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  events.forEach((e) => addEventListener(e, stop, { capture: true, passive: true }));
  let stable = 0, last = '', foundFor = 0;
  // The locator names things on the page (probes); until one of them is found the page is only placed by its document fraction.
  const named = !!(saved.l && Array.isArray(saved.l.probes) && saved.l.probes.length);
  try {
    if (saved.y && odxPictureHeavy(saved)) await odxWaitForPictures(700, () => touched);
    for (let i = 0; i < 100 && !touched; i++) {
      const applied = odxApplyOnce(saved);
      // The page that scrolls as a whole goes back by what was under the probes (right at any width and on another site variant); the
      // pixel offset is the last resort, for a page the locator could not read (or that has nothing resolvable yet).
      const placed = saved.l ? odxApplyLocator(saved.l) : null;
      if (saved.y && !placed && Math.abs(window.scrollY - saved.y) > 4) window.scrollTo({ left: 0, top: saved.y, behavior: 'instant' });
      // nothing to hold: no box, no place by name, the window at its top. (A page that scrolls a box of its own has `y` 0 at any place — its
      // locator is what says where it was.)
      if (!want && !saved.y && !saved.l) break;
      const sig = odxScrollers().map((el) => el.scrollHeight).join(',') + '|' + document.documentElement.scrollHeight;
      stable = (applied >= want && sig === last) ? stable + 1 : 0;
      last = sig;
      foundFor = placed && placed.how !== 'ratio' ? foundFor + 1 : 0;
      // A page that builds its content after its load event (measured 2026-11-04: a reader mounted its 222 pages 1.2 s after it, then
      // scrolled ITSELF to a place it kept) is not done when its height stops changing: what the probes name may not exist yet. So a
      // locator with names waits for one of them (~12 s at most: a bot check loading first held one back 7 s), and once it is placed by it,
      // holds it ~2 s against the page's own late scroll. A locator with nothing to name, or one that never resolves, ends as before.
      // The user's first touch ends it at once.
      const done = !named || i >= 80 ? stable >= 4 : foundFor >= 13 && stable >= 4;
      if (i >= 6 && done) break;
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    events.forEach((e) => removeEventListener(e, stop, true));
  }
  return touched ? 'user' : 'ok';
};
// The identity the page has NOW (the user agent override is the page's: its requests go out with it too).
const odxIdentity = () => (navigator.userAgentData ? navigator.userAgentData.mobile : /Mobi/.test(navigator.userAgent));
const odxFingerprint = async (ms = 1200) => {
  // a link that works once is not asked for behind the user's back (session_decisions._ONE_TIME)
  if (/[?&#](?:\w*token|code|otp|nonce|ticket|\w*signature)=[^&#]{12,}/i.test(location.href)) throw new Error('one-time address');
  const m = odxIdentity();       // which identity this request goes out with: two fetches under ONE identity compare nothing
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(location.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow', signal: ctl.signal });
    const body = await r.text();
    const tags = {};
    (body.slice(0, 400000).match(/<([a-zA-Z][a-zA-Z0-9-]*)/g) || []).forEach((m) => { const k = m.slice(1).toLowerCase(); tags[k] = (tags[k] || 0) + 1; });
    // The VISIBLE words too (scripts, styles, comments removed: a bot-detection script injected for one identity is not another page): two
    // variants can carry the same tags and different text. The 300 most frequent are enough to tell pages apart.
    const slice = body.slice(0, 400000);
    const visible = slice.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, ' ');
    const counts = {};
    (visible.replace(/<[^>]*>/g, ' ').toLowerCase().match(/[a-zçğıöşü]{3,24}/g) || []).forEach((w) => { counts[w] = (counts[w] || 0) + 1; });
    const words = Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 300));
    // The scripts and stylesheets the page loads (query removed): the two variants of a site almost always load different bundles.
    const res = [...new Set((slice.match(/<(?:script[^>]+src|link[^>]+href)=["'][^"']+/gi) || []).map((m) => m.replace(/^[\s\S]*=["']/, '').replace(/[?#].*$/, '')))].sort().slice(0, 120);
    const vp = (body.match(/<meta[^>]+name=["']?viewport\b[^>]*>/i) || [''])[0].replace(/\s+/g, ' ').slice(0, 160);   // quoted or not
    const u = new URL(r.url);
    return { s: r.status, h: u.host, u: u.pathname, v: r.headers.get('vary') || '', n: body.length, vp, tags, words, res, m };
  } finally {
    clearTimeout(timer);
  }
};
// The BEFORE half of that measurement, started by the capture that precedes a handoff: there the page still has the identity it was
// loaded with, and the fetch runs in the page while the display is prepared — the decision later reads it instead of fetching then.
// `want`: the identity the page is going to (nothing to measure when it already has it).
const odxStartBaseline = (want) => {
  if (typeof want !== 'boolean' || !/^https?:$/.test(location.protocol) || odxIdentity() === want) return false;
  const b = { url: location.href, at: Date.now(), p: odxFingerprint(4000).catch(() => null) };
  try { Object.defineProperty(window, '__odxBaseline', { value: b, configurable: true }); } catch (e) { return false; }
  return true;
};
const odxBaseline = () => {
  const b = window.__odxBaseline;
  return b && b.url === location.href && Date.now() - b.at < 60000 ? b : null;
};
"""

# Sizes a page's own script wrote in px for the width the page had then (see `_width_reload_verdict` / `_narrowed_verdict` for what they mean).
# `gaps` / `over`: the coarse symptoms, certain by themselves. `slack`: every px-sized box that its content does not fill, as how much of it
# is filled (0..1) — small ones too; what they mean is decided against the same read taken BEFORE the width changed.
_STALE_FN_JS = r"""
const odxStale = () => {
  let gaps = 0, over = 0;
  const slack = [];
  const vw = innerWidth;
  const els = document.querySelectorAll('[style*="height"], [style*="width"]');
  for (let i = 0; i < els.length && i < 4000; i++) {
    const el = els[i], st = el.style, r = el.getBoundingClientRect();
    const px = (v) => (v && /px$/.test(v) ? parseFloat(v) : 0);
    if (r.height > 0 && (px(st.minHeight) >= 100 || px(st.height) >= 100)) {
      let bottom = -1;
      for (const c of el.children) { const cr = c.getBoundingClientRect(); if (cr.height > 0) bottom = Math.max(bottom, cr.bottom); }
      // content that is not laid out (content-visibility: auto, off screen) says nothing: only boxes that have content count
      if (bottom >= 0) {
        const content = bottom - r.top, room = r.height - content;
        if (px(st.minHeight) >= 200 && content < r.height * 0.7 && room > 120) gaps++;
        if (room > 8 && room > r.height * 0.01 && slack.length < 60) slack.push(+(content / r.height).toFixed(3));
      }
    }
    if (/px$/.test(st.width) && r.right > vw + 2 && r.width > vw * 0.4) over++;
  }
  return { vw, gaps, over, slack };
};
"""

# helpers (paths, scrollers) | the locator (cdp_locator.py) | restore / fingerprint | stale sizes — one library, one place for each concern
_SCROLL_LIB_JS = _PAGE_HELPERS_JS + LOCATOR_JS + _PAGE_RESTORE_JS + _STALE_FN_JS


def _tab_state_js(want_mobile: bool, *, wait_ms: int = 0, with_fp: bool = False, fetch: bool = True) -> str:
    """What a tab says about itself before it is switched: the site it was loaded as (mobile / desktop), whether it is the tab the
    user sees, and what must survive a reload — the video's second and play state, where the page scrolls (window AND inner
    containers), the address. ``wait_ms``: a hidden tab may wait that long for its visibility (the browser lags a moment after the app's
    task moved). ``with_fp``: the visible tab that is the other site brings the baseline the reload decision compares with — the one
    the capture started (`odxStartBaseline`: reported as ``base``, read by the probe, never waited for here) or, without one and when
    ``fetch``, its own address fetched once now, BEFORE the user agent changes."""
    return "(async () => {" + _SCROLL_LIB_JS + f"""
  const vis = () => document.visibilityState === 'visible';
  if ({int(wait_ms)} > 0 && !vis()) await new Promise((r) => {{
    const t = setTimeout(r, {int(wait_ms)});
    document.addEventListener('visibilitychange', () => {{ if (vis()) {{ clearTimeout(t); r(); }} }});
  }});
  const v = [...document.querySelectorAll('video')].find((x) => x.duration > 0 && isFinite(x.duration));
  // what the document was LOADED as (stamped at its creation by a watcher, `_LOADED_AS_JS`); a page loaded before any watcher: what it says now
  const loadedAs = window.__odxLoadedAs || null;
  const mobile = loadedAs ? loadedAs === 'mobile' : (navigator.userAgentData ? navigator.userAgentData.mobile : /Mobi/.test(navigator.userAgent));
  const out = {{
    mobile, loadedAs, visible: vis(), t: v ? v.currentTime : null, playing: v ? (!v.paused && !v.ended) : null, since: Math.round(performance.now()),
    y: window.scrollY, url: location.href, host: location.hostname, c: odxCapture(), l: odxLocator(), vw: innerWidth,
    dirty: odxTyped(),
  }};
  if ({'true' if with_fp else 'false'} && vis() && mobile !== {'true' if want_mobile else 'false'} && /^https?:$/.test(location.protocol)) {{
    if (odxBaseline()) out.base = true;
    else if ({'true' if fetch else 'false'}) {{ try {{ out.fp = await odxFingerprint(); }} catch (e) {{}} }}
  }}
  return JSON.stringify(out);
}})()"""


def _probe_js(want_mobile: bool, *, fetch: bool = True) -> str:
    """Run after the user agent (and scale) changed: the same address again under the NEW identity, plus whether the page fits.
    A user-agent override reaches the page a moment after its command was sent, and a fetch made before that still goes out under the OLD
    identity (two identical answers, "same page" — measured). So the page first waits until it itself reports the new identity; if it never
    does, there is no fingerprint and the tab is reloaded. The capture's baseline, when it started one, comes back with it (``base``).
    ``fetch`` False: the layout only (the site's answer is already known, see `_known_variants`)."""
    want = 'true' if want_mobile else 'false'
    measure = """
  const b = odxBaseline();
  const [fp, base] = await Promise.all([odxFingerprint().catch((e) => { out.err = String(e).slice(0, 80); return null; }), b ? b.p : null]);
  if (fp) out.fp = fp;
  if (base) out.base = base;""" if fetch else ""
    return "(async () => {" + _SCROLL_LIB_JS + f"""
  for (let i = 0; i < 24 && odxIdentity() !== {want}; i++) await new Promise((r) => setTimeout(r, 25));
  if (odxIdentity() !== {want}) return JSON.stringify({{ err: 'identity-not-applied' }});
  // the layout under the new scale arrives a frame or two after the override: wait (bounded) for it to fit before it is judged
  for (let i = 0; i < 6 && innerWidth > screen.width * {_FIT_SLACK} + 1; i++) await new Promise((r) => setTimeout(r, 150));
  const out = {{ lay: {{ iw: innerWidth, sw: document.documentElement.scrollWidth, scr: screen.width }} }};{measure}
  return JSON.stringify(out);
}})()"""


def _build_nudge_script(saved_scroll: dict[str, Any] | None, *, blur: bool = True) -> str:
    """The in-place nudge after a display / density / width change: the page is told its viewport changed (at every phase of Android's
    settle window) and, unless it was just loaded, scrolled back to where the user was — by the LOCATOR (cdp_locator.py), pixels last.
    The place is then HELD until the page's layout has been still (a page draws itself again a moment after it hears its new width) and
    let go at the user's first touch. ``blur``: the focused field is left (a move to another screen: the keyboard's ghost goes with it);
    False for a window that only changed size — its user may be typing in it."""
    saved_is_top = "null"
    saved_x = "null"
    saved_y = "null"
    saved_locator = "null"
    saved_containers = "[]"
    if saved_scroll and isinstance(saved_scroll, dict):
        locator = clean_locator(saved_scroll.get("locator"))
        if locator is not None:
            saved_locator = json.dumps(locator)
        containers = saved_scroll.get("containers")
        if isinstance(containers, list):
            saved_containers = json.dumps([c for c in containers if isinstance(c, dict)][:3])
        if "isTop" in saved_scroll:
            saved_is_top = "true" if saved_scroll["isTop"] else "false"
        if "scrollX" in saved_scroll and isinstance(saved_scroll["scrollX"], (int, float)):
            saved_x = str(saved_scroll["scrollX"])
        if "scrollY" in saved_scroll and isinstance(saved_scroll["scrollY"], (int, float)):
            saved_y = str(saved_scroll["scrollY"])

    lib = _SCROLL_LIB_JS      # interpolated, not part of the f-string source: its braces need no escaping
    return f"""
    (() => {{
        {lib}
        const savedIsTop = {saved_is_top};
        const savedX = {saved_x};
        const savedY = {saved_y};
        const savedLocator = {saved_locator};
        const savedContainers = {saved_containers};
        // A document that was just (re)loaded has its scroll put back by the reload's own restore (one writer): this nudge leaves the
        // scroll alone there. It still tells the page its viewport changed at EVERY phase below — Android settles a display / density
        // change a few hundred ms late, and a page (a YouTube player, a left-aligned layout with a gap on the right) lays itself out
        // from the LAST resize it hears.
        const fresh = performance.now() < {_FRESH_LOAD_MS};

        const isTop = (savedIsTop !== null) ? savedIsTop : (window.scrollY <= 2);
        const targetX = (savedX !== null) ? savedX : window.scrollX;
        const targetY = (savedY !== null) ? savedY : window.scrollY;

        const root = document.documentElement;
        const body = document.body;

        // 1. Inhibit Blink scroll anchoring and reset text size adjust while the layout settles (the page's scale is the
        //    watcher's business: a session-scoped device-scale override, never a style written into the page)
        const prevRootAnchor = root ? root.style.overflowAnchor : '';
        const prevBodyAnchor = body ? body.style.overflowAnchor : '';

        if (root) {{
            root.style.overflowAnchor = 'none';
            root.style.webkitTextSizeAdjust = '100%';
            // Residue of the old inline-zoom compensation (a tab it touched keeps it until reload)
            if (root.style.zoom) root.style.zoom = '';
        }}
        if (body) {{
            body.style.overflowAnchor = 'none';
            body.style.webkitTextSizeAdjust = '100%';
        }}

        // 1b. Dismiss stale active input focus to release soft keyboard (IME) ghost layers
        if ({'true' if blur else 'false'} && document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {{
            try {{ document.activeElement.blur(); }} catch (e) {{}}
        }}

        // The user's own scroll wins: from their first touch the place is no longer put back (the page is still told about its viewport).
        let touched = false;
        const stop = () => {{ touched = true; }};
        const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
        const listens = typeof addEventListener === 'function';
        if (listens) inputs.forEach((e) => addEventListener(e, stop, {{ capture: true, passive: true }}));

        // 2. Back to the top when it was there; else to what the user was looking at (the locator), pixels only when it cannot be read
        const lockScroll = () => {{
            if (fresh) {{
                window.dispatchEvent(new Event('resize'));
                window.dispatchEvent(new Event('orientationchange'));
                return;
            }}
            if (!touched) {{
                // The boxes inside the page first (by how far down each was), then the place itself: the locator moves whatever scrolls
                // what the user was looking at — the window, or the box a page scrolls instead of it — and has the last word there.
                if (savedContainers.length) odxApplyOnce({{ c: savedContainers }});
                if (isTop) {{
                    window.scrollTo({{ left: 0, top: 0, behavior: 'instant' }});
                    try {{ const main = odxMain(); if (main) odxScrollTo(main, 0); }} catch (e) {{}}
                }} else if (!(savedLocator && odxApplyLocator(savedLocator))) {{
                    window.scrollTo({{ left: targetX, top: targetY, behavior: 'instant' }});
                }}
            }}
            window.dispatchEvent(new Event('resize'));
            window.dispatchEvent(new Event('orientationchange'));
        }};

        lockScroll();

        // 3. Multi-phase transition enforcement across Android configuration settle window
        setTimeout(lockScroll, 80);
        setTimeout(lockScroll, 250);
        setTimeout(() => {{
            lockScroll();
            if (root) root.style.overflowAnchor = prevRootAnchor;
            if (body) body.style.overflowAnchor = prevBodyAnchor;
            if (listens) inputs.forEach((e) => removeEventListener(e, stop, true));
            // 4. A page may lay itself out again well after the last phase (measured 2026-11-10: a reader draws its pages for the new width
            // 350 ms after it hears of it, and every page above the reader then changes height). The place is held the way a reload's
            // restore holds it: put back until the layout has been still, ended at once by the user's touch.
            if (!fresh && !isTop && !touched && (savedLocator || savedContainers.length)) {{
                odxRestoreAll({{ c: savedContainers, l: savedLocator, y: savedY }});
            }}
        }}, 600);

        return "OK";
    }})()
    """


_STALE_LAYOUT_JS = "(() => {" + _STALE_FN_JS + " return JSON.stringify(odxStale()); })()"

# The width the page has NOW and the symptom, read in one go (the tab watcher asks after its scale is in place).
_STALE_WIDTH_PROBE_JS = "(() => {" + _STALE_FN_JS + " return JSON.stringify({ vw: innerWidth, c: odxStale() }); })()"
# Is this document one the APP reloaded by itself (a browser that rebuilds its activity on a density change reloads its pages) and that
# nobody has put back yet? `__odxRestored` is set by `_restore_script`, so a reload this module made itself is never restored twice.
_ADOPT_PROBE_JS = f"window.__odxRestored ? 'owned' : (performance.now() < {_FRESH_LOAD_MS} ? 'fresh' : 'settled')"


def _restore_script(state: dict[str, Any]) -> str:
    """Runs in the reloaded page: puts back where it scrolled (window and inner containers) and, if it had one, its video at the second
    and play state it had. The two run side by side — a page with no video no longer waits for one — and this is the ONLY writer of
    the scroll after a reload (the layout nudge leaves a fresh page alone). It gives up the moment the user touches the page."""
    containers = state.get("c")
    held = state.get("sr")
    saved = json.dumps({
        "t": state.get("t"), "playing": state.get("playing"), "y": state.get("y"), "url": state.get("url"),
        "c": containers if isinstance(containers, list) else [],
        "l": clean_locator(state.get("l")),
        # the page's own scroll-restoration setting, held off by `_HOLD_SCROLL_RESTORATION_JS` before our reload: given back at the end
        "sr": held if held in ("auto", "manual") else None,
    })
    # The page starts its own player (autoplay) a moment after it loads: the saved play state is held for a few seconds, not set once.
    # The video is put at its second once, the play state is held for ~4 s, and for 12 s the video is watched: a site that starts at the
    # `t=` of its own address AFTER our seek (YouTube applies it when its player finishes loading) sends it back to that second — it is put
    # where it should be by now. (The address' own `t=` is also rewritten before the reload, see _retime_url; this is the safety net.)
    video = (
        "const video=async()=>{const a=new URL(saved.url);if(a.pathname!==location.pathname||"
        "a.searchParams.get('v')!==new URL(location.href).searchParams.get('v'))return;"
        "let moved=0;for(let i=0;i<64;i++){const v=[...document.querySelectorAll('video')].find(x=>x.duration>0&&isFinite(x.duration));"
        "if(!v&&i>=12&&saved.t==null)return;"
        "if(v){const now=Date.now();"
        "if(!moved){moved=now;if(saved.t!=null&&Math.abs(v.currentTime-saved.t)>1.5)v.currentTime=saved.t;}"
        "else if(saved.t!=null&&v.currentTime<saved.t-2)v.currentTime=saved.t+(saved.playing===false?0:(now-moved)/1000);"
        "if(now-moved<4500){if(saved.playing===false&&!v.paused)v.pause();else if(saved.playing===true&&v.paused)await v.play().catch(()=>{});}"
        "if(now-moved>12000)break;}"
        "await new Promise(r=>setTimeout(r,250));}};"
    )
    scroll = (
        "const scroll=async()=>{if(new URL(saved.url).pathname!==location.pathname)return;await odxRestoreAll(saved);};"
    )
    # Once per document (`__odxRestored`): whoever sends it — the watcher after its reload, the nudge on a page the app reloaded — the
    # first one is the restore, a second would be another writer. After a reload of OURS it starts at DOMContentLoaded, with the
    # browser's own restoration of that reload held off (see `_HOLD_SCROLL_RESTORATION_JS`); the page's setting goes back once the page
    # has loaded and the restore is done — the browser would otherwise have restored at the load event, not before.
    give_back = (
        "const giveBack=async()=>{if(saved.sr===null)return;if(document.readyState!=='complete')"
        "await new Promise(r=>addEventListener('load',r,{once:true}));await new Promise(r=>setTimeout(r,300));"
        "try{history.scrollRestoration=saved.sr;}catch(e){}};"
    )
    return ("(async (saved)=>{if(window.__odxRestored)return;window.__odxRestored=true;" + _SCROLL_LIB_JS + give_back + video + scroll
            + "try{await Promise.all([video(),scroll()]);}finally{await giveBack();}})(" + saved + ")")


# Run in the document a reload of OURS is about to replace. Measured in a real Chrome (2026-11-11): a reload puts the scroll back to the
# offset the page had in its OLD layout at the load event — over a restore that started at DOMContentLoaded and had finished (a page whose
# last picture landed 3.5 s later jumped from the reader's place to the old offset). Setting 'manual' in the NEW document is too late (the
# browser decided when the navigation began); set in the document being left, it holds for the reload. Answers the page's own setting,
# which the restore gives back (`saved.sr`); null when it could not be read (then nothing was changed and nothing is given back).
_HOLD_SCROLL_RESTORATION_JS = (
    "(() => { try { const sr = history.scrollRestoration; history.scrollRestoration = 'manual'; return sr; } catch (e) { return null; } })()"
)
