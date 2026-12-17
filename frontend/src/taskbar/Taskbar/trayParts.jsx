import React from 'react';
import { BatteryCharging, BatteryLow, BatteryMedium } from 'lucide-react';

import { cn } from '../../lib/utils.js';

// ---------------------------------------------------------------- yardımcı parçalar (çubuğa özgü)

// Sağ küme geometrisi (kompakt): orta alan (uygulama şeridi) olabildiğince geniş kalsın diye her ölçü tek yerden gelir.
//   tek düğme  32 px (rounded 9), simge 16 px
//   kapsül     30 px = 1 px kenarlık + 2 px iç boşluk + 24 px düğme; yarıçap 10 = iç yarıçap 7 + 3 (kenarlık + boşluk) → eş merkezli
//   küme içi   2 px aralık, ayraç 16 px yüksek · saat 32 px yüksek
// (Önceki ölçüler: tek düğme 36, kapsül düğmesi 28, simge 17 → sağ küme ~60 px daha genişti.)
export const TRAY_PILL = 'flex h-[30px] shrink-0 items-center gap-px self-center rounded-full border border-taskbar-border/50 bg-foreground/[0.03] p-0.5';
export const PILL_BUTTON = 'h-6 w-[26px] rounded-full';
export const PILL_HEIGHT = 'h-6 rounded-full px-2'; // metin taşıyan kapsül düğmeleri (sıcaklık, cihaz): yükseklik sabit, genişlik içeriğe göre

export function TrayDivider({ className }) {
  return <span aria-hidden="true" className={cn('mx-0 h-4 w-px shrink-0 self-center rounded-full bg-taskbar-border/70', className)} />;
}

/** Pil simgesi: şarjda şarj simgesi, %20 ve altında alçak pil (kırmızı), diğer durumda normal; yüzdeyle birlikte okunur. */
export function BatteryGlyph({ percent, charging }) {
  if (charging) return <BatteryCharging className="size-4 text-status-active" />;
  if (percent <= 20) return <BatteryLow className="size-4 text-destructive" />;
  return <BatteryMedium className="size-4 text-status-active" />;
}

// Başlatıcı (Grip): uygulama düğmeleriyle AYNI 44 px hedef ve 10 px yarıçap.
export function TaskbarButton({ label, active, className, onClick, children, ...rest }) {
  return (
    <button
      type="button"
      className={cn(
        'relative flex h-[44px] w-[44px] shrink-0 cursor-pointer select-none items-center justify-center rounded-xl text-taskbar-foreground/75 outline-none transition-colors duration-150 hover:bg-accent/65 hover:text-taskbar-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[20px] [&_svg]:stroke-[2.1]',
        active && 'bg-accent/80 text-taskbar-foreground shadow-xs',
        className
      )}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active ? true : undefined}
      data-tooltip={label}
      {...rest}
    >
      {children}
    </button>
  );
}

// Sistem tepsisi düğmesi: 32 px, 9 px yarıçap, 16 px simge (kapsül içinde `PILL_BUTTON` ile 26 × 24 px).
export function SystemTrayButton({ label, active, className, onClick, children, ...rest }) {
  return (
    <button
      type="button"
      className={cn(
        'relative flex h-8 w-8 shrink-0 cursor-pointer select-none items-center justify-center self-center rounded-full px-0 text-taskbar-foreground/85 outline-none transition-colors duration-150 hover:bg-accent/65 hover:text-taskbar-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:stroke-[1.9]',
        active && 'bg-accent text-accent-foreground',
        className
      )}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active ? true : undefined}
      data-tooltip={label}
      {...rest}
    >
      {children}
    </button>
  );
}
