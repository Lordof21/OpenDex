// An icon that answers a change of state by moving ITSELF: a short turn that springs back (switched on: a wider turn from
// smaller, as if it woke up; switched off: a small shrug). Nothing moves on the first paint or with reduced motion; the
// background behind it is not touched (a filling disc is not what an animated icon means).
import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils.js';

const SPRING = { type: 'spring', stiffness: 520, damping: 14, mass: 0.6 };

export function Kick({ on, children, className }) {
  const settled = useRef(false);
  const reduce = useReducedMotion();
  useEffect(() => { settled.current = true; }, []);
  const still = !settled.current || reduce;
  return (
    <motion.span
      key={String(on)}
      aria-hidden="true"
      className={cn('inline-flex', className)}
      initial={still ? false : on ? { rotate: -28, scale: 0.6 } : { rotate: 16, scale: 0.85 }}
      animate={{ rotate: 0, scale: 1 }}
      transition={SPRING}
    >
      {children}
    </motion.span>
  );
}

export default Kick;
