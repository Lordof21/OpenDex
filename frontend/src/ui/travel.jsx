// A row that slides to its new place when its list re-orders. (What travels between screens: ui/Morph.jsx.)
import React from 'react';
import { motion } from 'framer-motion';

export function Slide({ children }) {
  return <motion.div layout="position">{children}</motion.div>;
}
