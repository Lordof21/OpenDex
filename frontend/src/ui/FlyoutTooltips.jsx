// Every tooltip of the tray panel, in the app's own style. The panel is 376×560: a tooltip drawn by the element itself
// (CSS ::after) is cut at its edges and a `title` is the system's plain box, so both are replaced by one layer that places
// the box inside the panel. A `title` is lifted off its element while the pointer is on it and put back afterwards.
//
// `titlesOnly`: the one instance of a whole page (main.jsx) — it takes the plain `title`s that no panel's own layer sees (the app drawer, the
// title bars, Settings…) and leaves alone what has its own tooltip (`data-tooltip`: drawn by CSS) and what sits inside a panel (its own layer).
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Z_INDEX } from './zIndex.js';

export const TOOLTIP_DELAY_MS = 350;
const EDGE = 6;
const GAP = 7;

/** A name that is already on screen in full says nothing new in a box. */
function repeatsItself(element, text) {
  if (element.textContent.trim() !== text) return false;
  return ![element, ...element.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth);
}

export default function FlyoutTooltips({ titlesOnly = false }) {
  const [tip, setTip] = useState(null);     // { text, rect }
  const [place, setPlace] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    let owner = null;
    let lifted = null;                      // the `title` to give back
    let timer = null;
    const leave = () => {
      clearTimeout(timer);
      if (owner && lifted !== null && !owner.hasAttribute('title')) owner.setAttribute('title', lifted);
      owner = null;
      lifted = null;
      setTip(null);
    };
    const enter = (target) => {
      const element = target?.closest?.(titlesOnly ? '[title]' : '[data-tooltip], [title]');
      if (element === owner) return;
      leave();
      if (!element) return;
      if (titlesOnly && (element.hasAttribute('data-tooltip') || element.closest('[data-taskbar-panel]'))) return;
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
      timer = setTimeout(() => { if (element.isConnected) setTip({ text, rect: element.getBoundingClientRect() }); }, TOOLTIP_DELAY_MS);
    };
    const onOver = (event) => enter(event.target);
    const onOut = (event) => { if (!event.relatedTarget) leave(); };
    const onFocus = (event) => { if (event.target.matches?.(':focus-visible')) enter(event.target); };
    const listeners = [['pointerover', onOver], ['pointerout', onOut], ['focusin', onFocus], ['focusout', leave], ['pointerdown', leave], ['keydown', leave], ['scroll', leave], ['blur', leave]];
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
    const above = tip.rect.top - GAP - height;
    const top = above >= EDGE ? above : tip.rect.bottom + GAP;
    const left = Math.min(Math.max(EDGE, tip.rect.left + tip.rect.width / 2 - width / 2), window.innerWidth - width - EDGE);
    return setPlace({ top, left, from: above >= EDGE ? 4 : -4 });
  }, [tip]);

  return createPortal(
    <AnimatePresence>
      {tip && (
        <motion.div
          key={tip.text}
          ref={box}
          role="tooltip"
          className="pointer-events-none fixed w-max max-w-[240px] rounded-md border border-border bg-popover px-2 py-1 text-[11px] font-medium leading-[1.3] text-popover-foreground shadow-md"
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
