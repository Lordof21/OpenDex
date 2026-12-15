// Çekmecenin görünüm seçici kenar çubuğu, tepsi panelinin dilinde: Tümü · Favoriler · Sık kullanılanlar · Açık · Sistem · Gizli,
// her birinin sayısıyla. Seçili görünümü mürekkep (bg-primary) taşır ve basılana kayar; ikon kendi çizgisiyle oynar. Geniş pencerede
// dikey sütun, dar pencerede yatay hap satırı.

import React from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import { EyeOff, History, LayoutGrid, Layers, Settings2, Star } from 'lucide-react';
import { Kick } from '../../ui/Kick.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { VIEWS } from './launcherModel.js';

const ICONS = { all: LayoutGrid, favorites: Star, frequent: History, open: Layers, system: Settings2, hidden: EyeOff };

export const viewLabel = (view) => t(`launcher.v_${view}`);

export function LauncherRail({ view, counts, onSelect }) {
  return (
    <LayoutGroup id="launcher-rail">
      <nav
        aria-label={t('launcher.gorunumler')}
        className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto md:w-[188px] md:flex-col md:gap-0.5 md:overflow-x-visible md:pt-1"
      >
        {VIEWS.map((id) => {
          const Icon = ICONS[id];
          const active = view === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelect(id)}
              className={cn(
                'relative flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-full pl-3 pr-2 text-[12.5px] outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring',
                active ? 'z-10 font-semibold text-primary-foreground' : 'z-0 font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {active && (
                <motion.span
                  layoutId="launcher-rail-ink"
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-primary"
                  transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                />
              )}
              <Kick on={active} className="relative">
                <Icon className="size-4 shrink-0" strokeWidth={active ? 2 : 1.8} aria-hidden="true" />
              </Kick>
              <span className="relative min-w-0 flex-1 truncate text-left">{viewLabel(id)}</span>
              <span className={cn(
                'relative min-w-5 rounded-full px-1.5 text-center text-[10px] font-semibold leading-5 tabular-nums transition-colors duration-200',
                active ? 'bg-primary-foreground/15' : 'bg-muted',
              )}>
                {counts[id] ?? 0}
              </span>
            </button>
          );
        })}
      </nav>
    </LayoutGroup>
  );
}

export default LauncherRail;
