// The one "which of these is selected" indicator. A track holds real buttons; an inverted copy of them lies on top and is cut
// down with clip-path to the selected one, so a label turns light exactly where the pill's edge is (no colour transition to time).
//
// The two edges travel on their own: the one facing the travel direction arrives first, the other catches up — the pill
// stretches, it is never scaled (no distorted corners or text).
//
// Measured with offsetLeft/offsetWidth, not getBoundingClientRect: a parent that is still scaling in (a dialog, a panel) does
// not move the pill.
//
// Contract: the track is `position: relative`; its DIRECT children carry `data-pill-item`, the selected one
// `data-pill-active="true"`.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { animate, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { PILL } from './motion.js';

const ACTIVE = ':scope > [data-pill-active="true"]';
const same = (a, b) => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;

export function useSlidingPill(trackRef, activeKey, { axis = 'x', radius = 999, layoutKey = '', transition = null } = {}) {
  const top = useMotionValue(0);
  const right = useMotionValue(0);
  const bottom = useMotionValue(0);
  const left = useMotionValue(0);
  const opacity = useMotionValue(0);
  const clipPath = useTransform([top, right, bottom, left], ([t, r, b, l]) => `inset(${t}px ${r}px ${b}px ${l}px round ${radius}px)`);
  const reduce = useReducedMotion();
  const target = useRef(null);
  const lastKey = useRef(activeKey);

  const place = useCallback(() => {
    const track = trackRef.current;
    const el = track?.querySelector(ACTIVE);
    // Nothing selected, or not laid out (inside a `hidden` panel): draw nothing and measure again when it appears.
    if (!el || !el.offsetWidth) {
      target.current = null;
      opacity.set(0);
      return;
    }
    const next = {
      top: el.offsetTop,
      left: el.offsetLeft,
      right: track.clientWidth - el.offsetLeft - el.offsetWidth,
      bottom: track.clientHeight - el.offsetTop - el.offsetHeight,
    };
    const prev = target.current;
    // The ResizeObserver reports once as soon as it starts observing: the same box must not cut a running animation short.
    if (prev && same(prev, next)) return;
    const selectionChanged = lastKey.current !== activeKey;
    lastKey.current = activeKey;
    target.current = next;
    opacity.set(1);

    const values = { top, right, bottom, left };
    if (!prev || !selectionChanged || reduce) {
      for (const [side, value] of Object.entries(values)) value.jump(next[side]);
      return;
    }
    const [start, end] = axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];
    const forward = next[start] > prev[start];
    animate(values[start], next[start], transition ?? (forward ? PILL.trail : PILL.lead));
    animate(values[end], next[end], transition ?? (forward ? PILL.lead : PILL.trail));
    for (const side of axis === 'x' ? ['top', 'bottom'] : ['left', 'right']) values[side].jump(next[side]);
  }, [trackRef, activeKey, axis, reduce, transition, top, right, bottom, left, opacity]);

  useLayoutEffect(() => { place(); }, [place, layoutKey]);

  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    const track = trackRef.current;
    // The element's own window: a popped-out window has its own ResizeObserver.
    const Observer = track?.ownerDocument?.defaultView?.ResizeObserver;
    if (!track || !Observer) return undefined;
    const observer = new Observer(() => placeRef.current());
    observer.observe(track);
    track.querySelectorAll(':scope > [data-pill-item]').forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [trackRef, layoutKey]);

  /** A finger holds the pill: it stands `at` (1.5: half way between the second and the third), and nothing is chosen yet. */
  const slideTo = useCallback((at) => {
    const track = trackRef.current;
    const items = track ? [...track.querySelectorAll(':scope > [data-pill-item]')] : [];
    if (!items.length) return;
    const from = items[Math.min(items.length - 1, Math.max(0, Math.floor(at)))];
    const to = items[Math.min(items.length - 1, Math.max(0, Math.ceil(at)))];
    const part = at - Math.floor(at);
    const start = from.offsetLeft + (to.offsetLeft - from.offsetLeft) * part;
    const width = from.offsetWidth + (to.offsetWidth - from.offsetWidth) * part;
    left.jump(start);
    right.jump(track.clientWidth - start - width);
    target.current = { ...target.current, left: start, right: track.clientWidth - start - width };
  }, [trackRef, left, right]);
  /** Let go: from where it stands to the chosen one, also when that is the one it was on. */
  const release = useCallback(() => {
    lastKey.current = null;
    placeRef.current();
  }, []);

  return { clipPath, opacity, slideTo, release };
}
