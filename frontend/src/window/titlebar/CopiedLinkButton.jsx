// Title-bar "PC'de aç" for a link that was just copied in THIS window's app on the phone (links/copiedLinks.js). It is an offer, not a
// control: it comes in when the link is copied, and goes — when it is used, when a newer link replaces it, or after 30 seconds.
//
//   full header    : icon + "PC'de aç" (the site is in the tooltip)
//   medium, narrow : the icon alone, like its neighbours, with the same tooltip
import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ExternalLink } from 'lucide-react';
import { WindowControl } from '../../ui/IconButton.jsx';
import { openCopiedLink, useCopiedLink } from '../../links/copiedLinks.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

/** `enabled`: this window's app is a phone app (not Files, not a panel) — only then can a link have been copied in it. */
export default function CopiedLinkButton({ windowId, density, enabled }) {
  const link = useCopiedLink(enabled ? windowId : null);
  const reduced = useReducedMotion();
  const label = link ? t('links.pc_de_ac_site', { host: link.host }) : '';
  const open = () => openCopiedLink(windowId);
  const move = reduced ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 38, mass: 0.7 };

  return (
    <AnimatePresence initial={false}>
      {link && (
        <motion.div
          key="copied-link"
          className="flex shrink-0 items-center overflow-hidden"
          initial={{ opacity: 0, width: 0 }}
          animate={{ opacity: 1, width: 'auto' }}
          exit={{ opacity: 0, width: 0 }}
          transition={move}
          data-testid="titlebar-copied-link"
        >
          {density === 'full' ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
              aria-label={label}
              data-tooltip={label}
              data-tooltip-position="bottom"
              className={cn(
                'relative mx-0.5 flex h-7 shrink-0 cursor-pointer select-none items-center gap-1.5 overflow-hidden rounded-full px-2.5',
                'bg-accent text-[11.5px] font-semibold text-accent-foreground transition-colors duration-200',
                'hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              )}
            >
              <ExternalLink className="size-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <span className="whitespace-nowrap">{t('links.pc_de_ac')}</span>
            </button>
          ) : (
            <WindowControl label={label} onClick={open} className="text-accent-foreground">
              <ExternalLink className="size-4" />
            </WindowControl>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
