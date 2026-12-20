import React from 'react';
import { Thermometer } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { useDeviceLoadStore } from '../deviceLoadStore.js';
import { useSystemStore } from '../../state/systemStore.js';
import { SEVERITY, bodyTemp, fmt } from '../loadModel.js';
import { t } from '../../i18n/index.js';
/** Taskbar entry: the felt temperature at a glance; a status dot only for a critical finding (warnings wait in the panel). */
export function DeviceLoadTrayButton({ open, onOpen, className }) {
  const latest = useDeviceLoadStore((s) => s.samples[s.samples.length - 1]);
  const insights = useDeviceLoadStore((s) => s.insights);
  const measuring = useDeviceLoadStore((s) => s.enabled);
  const pushed = useSystemStore((s) => s.batteryInfo?.temperature_c); // the phone's free 5-second battery push, not a measurement
  // Switched off: the last sample would look current, so the battery's own pushed temperature stands in (nothing is asked of the phone).
  const temp = measuring ? bodyTemp(latest) : Number.isFinite(pushed) && pushed > 0 ? pushed : null;
  const worst = insights.reduce((acc, f) => (SEVERITY[f.severity]?.rank < SEVERITY[acc]?.rank ? f.severity : acc), 'good');
  const alert = worst === 'critical';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('telemetry.telefon_yukuvaluevalue2', { value: temp != null ? t('telemetry.value_derece', { value: fmt(temp, 1) }) : '', value2: alert ? `, ${SEVERITY[worst].label.toLowerCase()}` : '' })}
      data-tooltip={temp != null ? t('telemetry.telefon_value_c_yuk_paneli', { value: fmt(temp, 1) }) : measuring ? t('telemetry.telefon_yuku') : t('telemetry.olcum_kapali_ipucu')}
      className={cn(
        // Sağ küme kuralları (Taskbar.jsx): 10 px yarıçap, dış boşluk yok, klavye odak halkası.
        'relative inline-flex h-8 shrink-0 cursor-pointer select-none items-center gap-0.5 self-center rounded-full px-1 text-taskbar-foreground outline-none transition-colors duration-150 hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-ring',
        open && 'bg-accent text-accent-foreground',
        className,
      )}
    >
      <Thermometer className="size-4" strokeWidth={1.9} aria-hidden="true" />
      <span className="font-mono text-[10.5px] font-semibold tabular-nums">{temp != null ? `${fmt(temp, 0)}°` : '—'}</span>
      {alert && (
        <span
          className="absolute right-0.5 top-1 size-2 rounded-full ring-[1.5px] ring-taskbar"
          style={{ background: SEVERITY[worst].color }}
          aria-hidden="true"
        />
      )}
    </button>
  );
}
