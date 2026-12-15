// Where screens replace each other inside one window (the tray panel), a name travels from what was pressed to the next
// screen's title and back, and re-ordered rows slide. Elsewhere (the desktop's taskbar panels, which share these components)
// both are plain markup.
import React, { createContext, useContext } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';

/** Where the panel is (false: nothing travels). Names are measured when THIS changes, not on every render: a tab sliding
 *  past would otherwise be read as a move. */
export const Travels = createContext(false);

/** The same `id` at both ends. One line height at both ends too, so the text scales evenly on its way. */
export function Travel({ id, children, className, style }) {
  const where = useContext(Travels);
  if (!where) return className ? <span className={className}>{children}</span> : <>{children}</>;
  return (
    <motion.span layoutId={`nav-${id}`} layoutDependency={where} className={cn('inline-block max-w-full font-semibold leading-[1.25]', className)} style={style}>
      {children}
    </motion.span>
  );
}

/** A row that slides to its new place when the list re-orders. */
export function Slide({ children }) {
  return useContext(Travels) ? <motion.div layout="position">{children}</motion.div> : children;
}
