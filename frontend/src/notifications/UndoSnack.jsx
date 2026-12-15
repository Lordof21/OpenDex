// "Temizlendi · Geri al" şeridi: silme UNDO_MS boyunca geri alınabilir; alttaki çubuk kalan süreyi gösterir.
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Undo2 } from 'lucide-react';
import { EASE_OUT } from './notificationMotion.js';
import { UNDO_MS } from './useUndoableDismiss.js';
import { t } from '../i18n/index.js';

export default function UndoSnack({ count, round, onUndo }) {
  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          key="undo"
          role="status"
          initial={{ opacity: 0, y: 14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.97 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="absolute inset-x-3 bottom-3 z-30 overflow-hidden rounded-full bg-primary text-primary-foreground shadow-lg"
        >
          <div className="flex h-11 items-center gap-2 pl-4 pr-1.5">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t('notifications.temizlendi_count', { count })}</span>
            <button
              type="button"
              onClick={onUndo}
              className="group flex h-8 items-center gap-1.5 rounded-full bg-primary-foreground/12 px-3 text-[12px] font-semibold outline-none transition-colors hover:bg-primary-foreground/20 focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <Undo2 className="size-3.5 transition-transform duration-300 group-hover:-rotate-45" aria-hidden="true" />
              {t('notifications.geri_al')}
            </button>
          </div>
          {/* key = silme turu: yeni silmede geri sayım baştan başlar */}
          <span key={round} className="notif-countdown absolute inset-x-5 bottom-0 block h-0.5 rounded-full bg-primary-foreground/45" style={{ animationDuration: `${UNDO_MS}ms` }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
