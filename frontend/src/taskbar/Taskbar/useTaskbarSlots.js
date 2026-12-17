import React, { useState, useLayoutEffect, useRef } from 'react';


import { appSlotsAvailable } from '../taskbarModel.js';

/** How many app buttons fit in the middle of the bar, measured from the bar and its two sides. */
export function useTaskbarSlots() {
  const navRef = useRef(null);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const launcherRef = useRef(null);
  const measureRef = useRef(null);
  const [appSlots, setAppSlots] = useState(Infinity);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const widthOf = (el) => (el ? el.getBoundingClientRect().width : 0);
    const measure = () => {
      const paddingX = parseFloat(window.getComputedStyle(nav).paddingLeft) || 0;
      const next = appSlotsAvailable({
        navWidth: nav.clientWidth,
        paddingX,
        sideWidth: Math.max(widthOf(leftRef.current?.firstElementChild), widthOf(rightRef.current)),
        launcherWidth: widthOf(launcherRef.current),
      });
      setAppSlots((current) => (current === next ? current : next));
    };
    measureRef.current = measure;
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    [nav, leftRef.current, leftRef.current?.firstElementChild, rightRef.current, launcherRef.current]
      .filter(Boolean)
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return { navRef, leftRef, rightRef, launcherRef, measureRef, appSlots };
}
