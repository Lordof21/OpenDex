import React from 'react';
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

// Pil simgesi: ince çerçeve + 5 yuvarlak parça (her biri %20). Dolu parça sayısı yüzdeyi söyler; son (kısmi) parça oranında soluk yanar, boşlar
// silik kalır — yüzde 53 → 2 tam parça + üçüncü yarı yarıya. Şarjta parçalar yeşil ve ortada bir şimşek (çevresinde çubuğun zemin rengiyle ince
// bir halka: parçaların üstünde de okunur); %20 ve altında (şarjda değilken) tek kalan parça kırmızı; diğer durumda çubuğun yazı rengi.
// Çizgi kalınlığı 1,5 (taskbar'ın 1,9'luk 16 px simgelerinden bir tık ince: simge 22 × 11 px, daha geniş). Rakam yanında ayrı yazılır.
const BATTERY_SEGMENTS = 5;
const BATTERY_BOLT = 'M12.6 2.4 L8.2 6.5 H10.9 L9.7 9.8 L14.1 5.7 H11.4 Z';

export function BatteryGlyph({ percent, charging }) {
  const level = Math.min(100, Math.max(0, Number(percent) || 0));
  const low = !charging && level <= 20;
  const filled = level / (100 / BATTERY_SEGMENTS);
  return (
    <svg
      viewBox="0 0 24 12"
      className={cn('!h-[11px] !w-[22px] shrink-0', charging ? 'text-status-active' : low ? 'text-destructive' : 'text-taskbar-foreground')}
      fill="none"
      aria-hidden="true"
      data-testid="battery-glyph"
      data-state={charging ? 'charging' : low ? 'low' : 'normal'}
    >
      <rect x="0.75" y="0.75" width="20.5" height="10.5" rx="3" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" />
      <path d="M22.75 4.2v3.6" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" strokeLinecap="round" />
      {Array.from({ length: BATTERY_SEGMENTS }, (_, i) => {
        const part = Math.min(1, Math.max(0, filled - i));
        return (
          <rect
            key={i}
            data-segment={part > 0 ? (part >= 1 ? 'full' : 'part') : 'empty'}
            x={2.75 + i * 3.5}
            y="3.25"
            width="2.5"
            height="5.5"
            rx="1.25"
            fill="currentColor"
            opacity={part > 0 ? 0.4 + 0.6 * part : 0.16}
          />
        );
      })}
      {charging && (
        <path d={BATTERY_BOLT} fill="var(--taskbar-foreground)" stroke="var(--taskbar)" strokeWidth="1.1" strokeLinejoin="round" paintOrder="stroke" />
      )}
    </svg>
  );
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
