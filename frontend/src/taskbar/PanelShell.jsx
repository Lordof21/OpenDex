import React, { createContext, forwardRef, useContext } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { Z_INDEX } from '../ui/zIndex.js';
import FlyoutTooltips from '../ui/FlyoutTooltips.jsx';

/** Inside a host that is already a panel (the tray flyout), a DeX panel is just its content filling the space. */
export const EmbeddedPanel = createContext(false);
/** The tray panel's LOOK (cards, ink, round back button) outside the tray panel: the taskbar's quick control centre speaks it
 *  too. Sizing and placement still follow EmbeddedPanel. */
export const PanelLook = createContext(false);
export const usePanelLook = () => {
  const looks = useContext(PanelLook);
  const embedded = useContext(EmbeddedPanel);
  return looks || embedded;
};

export const PanelShell = forwardRef(function PanelShell({ children, className, style, ...motionProps }, ref) {
  if (useContext(EmbeddedPanel)) {
    return <section ref={ref} className={cn(className, 'static h-full max-h-full w-full overflow-hidden')}>{children}</section>;
  }
  return (
    <motion.section
      ref={ref}
      data-taskbar-panel=""
      {...motionProps}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      style={{ zIndex: Z_INDEX.flyout, ...style }}
      className={cn(
        'absolute bottom-[calc(100%+16px)] z-flyout max-h-[calc(100vh-82px)] overflow-hidden rounded-2xl border border-taskbar-border bg-popover text-popover-foreground shadow-2xl liquid-edge sm:bg-popover/95',
        className
      )}
    >
      {children}
      {/* The tray flyout has this layer of its own; a panel of the taskbar (main window) would otherwise show the system's plain `title` box. */}
      <FlyoutTooltips />
    </motion.section>
  );
});

export default PanelShell;
