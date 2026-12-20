// A box whose height is set by its content (or by a class) slides between the two heights when `key` changes — the
// panel that shrinks to its "measuring is off" size and grows back. Sizes are written to the DOM directly (no React render per
// frame), "reduce motion" makes it instant, and the box is released to its own height afterwards. Between morphs a
// ResizeObserver remembers the current height, so a list that grew inside the box is the next morph's starting point.

import { useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';

const EASE = 'cubic-bezier(0.3, 0, 0.15, 1)'; // the same curve as SmoothHeight

export function useHeightMorph(ref, key, ms = 320) {
  const reduce = useReducedMotion();
  const last = useRef(null);
  const morphing = useRef(false);
  const timer = useRef(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    last.current = el.getBoundingClientRect().height;
    const watch = new ResizeObserver(() => {
      if (!morphing.current) last.current = el.getBoundingClientRect().height;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);

  const first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (first.current) {
      first.current = false;
      return undefined;
    }
    if (!el) return undefined;
    const from = last.current;
    clearTimeout(timer.current);
    morphing.current = false;
    Object.assign(el.style, { transition: 'none', height: '' });
    const to = el.getBoundingClientRect().height;
    last.current = to;
    if (reduce || from == null || Math.abs(from - to) < 1) return undefined;
    morphing.current = true;
    el.style.height = `${from}px`;
    void el.offsetHeight;
    Object.assign(el.style, { transition: `height ${ms}ms ${EASE}`, height: `${to}px` });
    timer.current = setTimeout(() => {
      Object.assign(el.style, { transition: '', height: '' });
      morphing.current = false;
      last.current = el.getBoundingClientRect().height;
    }, ms + 30);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when `key` changes
  }, [key]);
}
