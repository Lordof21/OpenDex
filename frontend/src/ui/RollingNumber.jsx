// A figure that rolls from the old value to the new one. It starts AT the value (no count-up from zero each time a panel
// opens), so only a real change is animated.
import React, { useEffect } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { DUR, EASE } from './motion.js';

export function RollingNumber({ value }) {
  const reduce = useReducedMotion();
  const current = useMotionValue(value);
  const text = useTransform(current, (v) => String(Math.round(v)));
  useEffect(() => {
    if (reduce) {
      current.jump(value);
      return undefined;
    }
    const controls = animate(current, value, { duration: DUR.slow, ease: EASE.calm });
    return () => controls.stop();
  }, [value, reduce, current]);
  return <motion.span>{text}</motion.span>;
}

export default RollingNumber;
