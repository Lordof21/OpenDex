// Tek modal kabuğu: karartma + kart + Esc (escapeStack: yalnız EN ÜSTTEKİ katman kapanır) + dış tıklamayla kapatma.
// Desktop (2 modal), KeymapperOverlay, "Cihaz bağla" (devices/ConnectDialog) ve NoticeDialog aynı kabuğu kullanır.
import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { useModalFocus } from './useModalFocus.js';
import { modalCardVariants, modalOverlayVariants } from './motion.js';

export function Dialog({
  open,
  onClose,
  label, // erişilebilir ad (aria-label)
  closeOnBackdrop = true,
  closeOnEscape = true,
  position = 'fixed', // 'fixed' (tüm ekran) | 'absolute' (bir kabuğun içinde, ör. NoticeDialog)
  layer = 'z-modal', // 'z-modal' | 'z-flyoutDialog'
  align = 'center', // 'center' | 'top'
  className, // kart sınıfları (genişlik vb.)
  overlayClassName,
  cardProps, // karta ek motion props (ör. "Cihaz bağla" penceresinin `layout` yükseklik animasyonu)
  children,
}) {
  const cardRef = useRef(null);
  useModalFocus(open, cardRef);

  useEffect(() => {
    if (!open || !closeOnEscape || !onClose) return undefined;
    return pushEscapeHandler(() => onClose());
  }, [open, closeOnEscape, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="dialog-overlay"
          variants={modalOverlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className={cn(
            position === 'absolute' ? 'absolute' : 'fixed',
            'dex-scroll inset-0 flex items-start justify-center overflow-y-auto bg-background/60 p-4 backdrop-blur-sm',
            align === 'top' && 'pt-10',
            layer,
            overlayClassName,
          )}
          onClick={closeOnBackdrop && onClose ? () => onClose() : undefined}
        >
          <motion.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            tabIndex={-1}
            variants={modalCardVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            {...cardProps}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'w-full max-w-md rounded-2xl border border-border/80 bg-popover/95 text-popover-foreground shadow-window backdrop-blur-2xl',
              align !== 'top' && 'my-auto',
              className,
            )}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default Dialog;
