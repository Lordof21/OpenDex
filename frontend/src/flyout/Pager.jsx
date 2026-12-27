// The tabs as pages side by side: switching slides the old one out and the new one in TOGETHER, on the compositor (a CSS
// transform), so it stays smooth whatever React is doing. Every page stays laid out (scroll, search text and measurements
// survive); one that is off screen is inert and, once it has left, invisible.
import React from 'react';

// The curve a phone's pager uses; the tab pill travels on the same one (FlyoutApp).
export const PAGER_MS = 380;
export const PAGER_EASE = [0.32, 0.72, 0, 1];
const CURVE = `cubic-bezier(${PAGER_EASE.join(',')})`;

/** Where a page stands, `offset` pages from the present one. Also written by hand while a finger draws the pages along (flyout/Dock.jsx). */
export const pageStyle = (offset) => ({
  transform: offset === 0 ? 'none' : `translateX(${offset * 100}%)`,
  visibility: offset === 0 ? 'visible' : 'hidden',
  // Leaving: visible until it has left. Arriving: visible at once.
  transition: `transform ${PAGER_MS}ms ${CURVE}, visibility 0s linear ${offset === 0 ? 0 : PAGER_MS}ms`,
});

export function Page({ offset, children, ...rest }) {
  const here = offset === 0;
  return (
    <div
      {...rest}
      aria-hidden={here ? undefined : true}
      // React 18 knows no `inert` prop: the attribute is written as a string.
      inert={here ? undefined : ''}
      className="absolute inset-0 motion-reduce:!transition-none"
      style={pageStyle(offset)}
    >
      {children}
    </div>
  );
}

export default Page;
