// The window switcher (Ctrl+Tab): the cards, in the order the windows were last used. Which one is picked is the store's
// (store/shortcutsSlice.js `switcher`), stepped by the shortcut; letting go of the held key goes there.
import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { useWindowStore } from './windowStore.js';
import AppIcon from '../ui/AppIcon.jsx';
import { iconPackageOf } from './workspacePackage.js';
import { t } from '../i18n/index.js';

function cardOf(item) {
  if (item.settings) return { name: t('common.opendex_ayarlari'), detail: t('window.sistem_ayarlari'), iconPackage: 'opendex' };
  const w = item.window;
  return { name: w.title || w.display_name || w.package || t('common.pencere_2'), detail: w.package || t('common.uygulama'), iconPackage: iconPackageOf(w) };
}

export default function AltTabSwitcher() {
  const switcher = useWindowStore((s) => s.switcher);
  const open = Boolean(switcher);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyUp = (event) => {
      if (event.key === useWindowStore.getState().switcher?.heldKey) useWindowStore.getState().endSwitcher(true);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      useWindowStore.getState().endSwitcher(false);
    };
    const onBlur = () => useWindowStore.getState().endSwitcher(false);   // the key's release will never be seen
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[95] grid place-items-center select-none" role="dialog" aria-label={t('window.pencere_degistirici')}>
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.12 }}
        className="flex max-w-[calc(100vw-48px)] flex-wrap justify-center gap-3 rounded-[24px] border border-border bg-popover/95 p-3 shadow-window liquid-edge"
      >
        {switcher.items.map((item, index) => {
          const card = cardOf(item);
          const picked = index === switcher.index;
          return (
            <div
              key={item.id}
              aria-current={picked ? 'true' : undefined}
              className={`w-36 rounded-2xl border p-3 text-center transition-colors ${picked ? 'border-transparent bg-primary text-primary-foreground' : 'border-border/70 bg-card text-foreground shadow-xs'}`}
            >
              <div className="mx-auto mb-2 grid size-10 place-items-center">
                <AppIcon pkg={card.iconPackage} displayName={card.name} size={40} />
              </div>
              <p className="truncate text-[12px] font-semibold">{card.name}</p>
              <p className={`truncate text-[11px] ${picked ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>{card.detail}</p>
            </div>
          );
        })}
      </motion.div>
    </div>
  );
}
