// Bildirim merkezinin süzgeç çubuğu: [Tümü] [Okunmamış] │ uygulama çipleri (ikon + sayı). Tek dokunuşla süzer, tekrar dokununca kaldırır.
// Gereksiz çip gösterilmez: tek uygulama varsa uygulama çipleri, okunmamış yoksa "Okunmamış" çıkmaz.
// Tepsi panelinin dilinde: seçili çip mürekkepte ve mürekkep bir çipten ötekine KAYAR (durum süzgeci ve uygulama süzgeci ayrı
// iki mürekkep: ikisi birlikte seçili olabilir). Uygulama çipinde yalnız ikon ve sayı var (ad yalnız ekran okuyucuya söylenir).
import React, { useRef } from 'react';
import { motion } from 'framer-motion';
import AppIcon from '../ui/AppIcon.jsx';
import { useHorizontalWheel } from './useHorizontalWheel.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const CHIP = 'group relative flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold outline-none transition-[color,transform] duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-95 cursor-pointer';
const INK = { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 };

function Count({ children }) {
  return <span className="relative text-[11px] font-semibold tabular-nums opacity-65">{children}</span>;
}

/** One chip: a quiet ground, and the ink of its group when chosen. */
function Chip({ chosen, ink, className, children, ...props }) {
  return (
    <button type="button" aria-pressed={chosen} className={cn(CHIP, chosen ? 'z-10 text-primary-foreground' : 'z-0 text-muted-foreground hover:text-foreground', className)} {...props}>
      <span aria-hidden="true" className="absolute inset-0 rounded-full bg-muted transition-colors duration-150 group-hover:bg-accent" />
      {chosen && <motion.span layoutId={ink} aria-hidden="true" className="absolute inset-0 rounded-full bg-primary" transition={INK} />}
      {children}
    </button>
  );
}

export default function NotificationToolbar({ total, unread, filter, onFilter, facets, app, onApp }) {
  const stripRef = useRef(null);
  useHorizontalWheel(stripRef); // fare tekerleği çip satırını yatay kaydırır (Shift gerekmez)
  const showUnread = unread > 0 || filter === 'unread';
  const showApps = facets.length > 1;
  if (!showUnread && !showApps) return null;
  const everything = filter === 'all' && !app;

  return (
    <div
      ref={stripRef}
      role="toolbar"
      aria-label={t('notifications.bildirimleri_sirala')}
      className="no-scrollbar -mx-4 mt-2.5 flex items-center gap-1.5 overflow-x-auto px-4 pb-0.5"
      style={{ maskImage: 'linear-gradient(to right, transparent, #000 16px, #000 calc(100% - 16px), transparent)' }}
    >
      <Chip ink="notif-state-ink" chosen={everything} onClick={() => { onFilter('all'); onApp(null); }}>
        <span className="relative">{t('notifications.tumu')}</span>
        <Count>{total}</Count>
      </Chip>
      {showUnread && (
        <Chip ink="notif-state-ink" chosen={filter === 'unread'} onClick={() => onFilter(filter === 'unread' ? 'all' : 'unread')}>
          <span className="relative">{t('notifications.okunmamis')}</span>
          <Count>{unread}</Count>
        </Chip>
      )}
      {showApps && <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden="true" />}
      {showApps &&
        facets.map((facet) => (
          <Chip
            key={facet.key}
            ink="notif-app-ink"
            chosen={app === facet.key}
            className="pl-1.5"
            aria-label={`${facet.appName} ${facet.count}`}
            onClick={() => onApp(app === facet.key ? null : facet.key)}
          >
            <span className="relative flex transition-transform duration-200 group-hover:scale-110">
              <AppIcon pkg={facet.pkg} displayName={facet.appName} size={18} className="rounded-[28%]" />
            </span>
            <Count>{facet.count}</Count>
          </Chip>
        ))}
    </div>
  );
}
