// Every tooltip of a page (`data-tooltip`, `title`), in the app's own style, drawn above everything: a box drawn by the element itself is
// cut where a panel, a scrolling list or the window ends, and a `title` is the system's plain box. Mounted ONCE per page (main.jsx, the
// tray panel). A `title` is lifted off its element while the pointer is on it and put back afterwards.
//
//   data-tooltip            the text; none is shown when it only repeats a name that is on screen in full
//   data-tooltip-cut        shown only while something inside the element is cut short (a tile whose value did not fit)
//   data-tooltip-position   'bottom' | 'right': where it prefers to open (above by default); it turns round when there is no room
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Z_INDEX } from './zIndex.js';

export const TOOLTIP_DELAY_MS = 350;
const EDGE = 6;
const GAP = 7;
const WIDE = 160;

/** A name that is already on screen in full says nothing new in a box. */
function repeatsItself(element, text) {
  if (element.textContent.trim() !== text) return false;
  return ![element, ...element.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth);
}

const cutShort = (element) => [element, ...element.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 6);

export default function Tooltips() {
  const [tip, setTip] = useState(null);     // { text, rect }
  const [place, setPlace] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    let owner = null;
    let lifted = null;                      // the `title` to give back
    let timer = null;
    let x = null;                           // where the pointer is: over a wide row the box opens there, not in the row's middle
    const leave = () => {
      clearTimeout(timer);
      if (owner && lifted !== null && !owner.hasAttribute('title')) owner.setAttribute('title', lifted);
      owner = null;
      lifted = null;
      setTip(null);
    };
    const enter = (target) => {
      const element = target?.closest?.('[data-tooltip], [title]');
      if (element === owner) return;
      leave();
      if (!element) return;
      const title = element.getAttribute('title');
      const text = (element.getAttribute('data-tooltip') || title || '').trim();
      owner = element;
      if (title !== null) {
        lifted = title;
        element.removeAttribute('title');   // or the system draws its own box beside ours
        // A title may have been all the element was called.
        if (!element.hasAttribute('aria-label') && !element.textContent.trim()) element.setAttribute('aria-label', title);
      }
      if (!text || repeatsItself(element, text)) return;
      if (element.hasAttribute('data-tooltip-cut') && !cutShort(element)) return;
      timer = setTimeout(() => {
        if (element.isConnected) setTip({ text, rect: element.getBoundingClientRect(), at: x, side: element.dataset.tooltipPosition });
      }, TOOLTIP_DELAY_MS);
    };
    const onOver = (event) => { x = event.clientX; enter(event.target); };
    const onMove = (event) => { x = event.clientX; };
    const onOut = (event) => { if (!event.relatedTarget) leave(); };
    const onFocus = (event) => { if (event.target.matches?.(':focus-visible')) { x = null; enter(event.target); } };
    const listeners = [['pointerover', onOver], ['pointerout', onOut], ['pointermove', onMove], ['focusin', onFocus], ['focusout', leave], ['pointerdown', leave], ['keydown', leave], ['scroll', leave], ['blur', leave]];
    listeners.forEach(([type, listener]) => document.addEventListener(type, listener, true));
    return () => {
      leave();
      listeners.forEach(([type, listener]) => document.removeEventListener(type, listener, true));
    };
  }, []);

  // Measured, then put above what it names (below when there is no room), inside the panel.
  useLayoutEffect(() => {
    if (!tip || !box.current) return setPlace(null);
    const { offsetWidth: width, offsetHeight: height } = box.current;
    const { rect, at, side } = tip;
    if (side === 'right' && rect.right + GAP + width <= window.innerWidth - EDGE) {
      return setPlace({ top: Math.max(EDGE, rect.top + rect.height / 2 - height / 2), left: rect.right + GAP, from: 0 });
    }
    const above = rect.top - GAP - height;
    const below = rect.bottom + GAP;
    const fitsBelow = below + height <= window.innerHeight - EDGE;
    const up = side === 'bottom' && fitsBelow ? false : above >= EDGE || !fitsBelow;
    const middle = rect.width > WIDE && at != null ? Math.min(Math.max(at, rect.left), rect.right) : rect.left + rect.width / 2;
    const left = Math.min(Math.max(EDGE, middle - width / 2), window.innerWidth - width - EDGE);
    return setPlace({ top: up ? Math.max(EDGE, above) : below, left, from: up ? 4 : -4 });
  }, [tip]);

  return createPortal(
    <AnimatePresence>
      {tip && (
        <motion.div
          key={tip.text}
          ref={box}
          role="tooltip"
          className="pointer-events-none fixed w-max max-w-[260px] whitespace-pre-line rounded-[10px] border border-border bg-popover px-2.5 py-1.5 text-[11px] font-medium leading-[1.3] text-popover-foreground shadow-md"
          style={{ zIndex: Z_INDEX.flyoutNested + 1, top: place?.top ?? 0, left: place?.left ?? 0, visibility: place ? 'visible' : 'hidden' }}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: place ? 1 : 0, y: place ? 0 : place?.from ?? 4 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: 0.14 }}
        >
          {tip.text}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
