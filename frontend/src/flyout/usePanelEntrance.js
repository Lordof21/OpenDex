// The tray panel's content rises in on every opening. The window itself is shown by the shell before the page is told, so the
// content is made transparent when the panel HIDES (a plain style write: it needs no animation frame in a hidden window) and
// animated back when it opens. `focus` is the safety net for a missed visibility event.
import { useEffect, useLayoutEffect } from 'react';

const FRAMES = [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }];
const TIMING = { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

export function usePanelEntrance(ref, opening, hiddenAt) {
  useLayoutEffect(() => {
    if (hiddenAt && ref.current) ref.current.style.opacity = '0';
  }, [ref, hiddenAt]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.opacity = '';
    if (opening && !reducedMotion()) element.animate?.(FRAMES, TIMING);
  }, [ref, opening]);

  useEffect(() => {
    const reveal = () => { if (ref.current) ref.current.style.opacity = ''; };
    window.addEventListener('focus', reveal);
    return () => window.removeEventListener('focus', reveal);
  }, [ref]);
}
