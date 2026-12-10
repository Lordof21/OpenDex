import { useEffect, useRef } from 'react';
import { pushEscapeHandler } from './escapeStack.js';

/**
 * A floating layer (menu, popover) closes on Escape (top-most first, see escapeStack.js), on a press outside everything in
 * `inside` (refs or elements) and on the window events in `closeOn` ('blur', 'resize', 'wheel').
 */
export function useDismiss(onClose, { inside, closeOn = [], enabled = true, onEscape } = {}) {
  // Read through a ref so a new callback on each render does not re-order the Escape stack.
  const latest = useRef(null);
  latest.current = { onClose, inside, onEscape };
  const events = closeOn.join(' ');
  useEffect(() => {
    if (!enabled) return undefined;
    const close = () => latest.current.onClose();
    const removeEscape = pushEscapeHandler(() => (latest.current.onEscape ?? latest.current.onClose)());
    const onDown = (event) => {
      const held = latest.current.inside.some((item) => (item?.current ?? item)?.contains?.(event.target));
      if (!held) close();
    };
    const names = events ? events.split(' ') : [];
    window.addEventListener('pointerdown', onDown, true);
    names.forEach((name) => window.addEventListener(name, close, { passive: true }));
    return () => {
      removeEscape();
      window.removeEventListener('pointerdown', onDown, true);
      names.forEach((name) => window.removeEventListener(name, close));
    };
  }, [enabled, events]);
}
