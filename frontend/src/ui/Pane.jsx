// A tab panel that stays mounted (scroll position, search text and focus survive) and slides in from the side it lives on.
// Only the entrance moves: the outgoing panel is `hidden` at once, so a click is answered immediately.
// Declarative on purpose: imperative animation controls are stopped by StrictMode's effect replay and can leave a panel at
// opacity 0 in development.
import React, { useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { PANE_SHIFT_PX, paneTransition } from './motion.js';

/** -1 | 0 | 1: which way the selection last moved (0 until it moves). */
export function useDirection(index) {
  const memory = useRef({ index, direction: 0 });
  if (memory.current.index !== index) memory.current = { index, direction: Math.sign(index - memory.current.index) };
  return memory.current.direction;
}

export function Pane({ active, direction = 0, children, ...rest }) {
  const reduce = useReducedMotion();
  const from = reduce ? 0 : PANE_SHIFT_PX * direction;
  return (
    <motion.div
      {...rest}
      hidden={!active}
      initial={direction ? { opacity: 0, x: from } : false}
      animate={active ? { opacity: 1, x: from ? [from, 0] : 0 } : { opacity: 0 }}
      transition={active ? paneTransition : { duration: 0 }}
    >
      {children}
    </motion.div>
  );
}

export default Pane;
