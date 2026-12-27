import { useEffect } from 'react';
import { useWindowStore } from './windowStore.js';

// Shorter than useWindowAutoResize's 250 ms: the frames have their new boxes before the phone is asked for a new size.
const SETTLED_MS = 150;

/** Keeps the desktop's windows reachable when the desktop itself changes size: another monitor, a lower resolution, OpenDeX's own window made smaller. */
export function useDesktopFit(active) {
  useEffect(() => {
    if (!active) return undefined;
    let timer = null;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => useWindowStore.getState().fitWindowsToDesktop(), SETTLED_MS);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, [active]);
}
