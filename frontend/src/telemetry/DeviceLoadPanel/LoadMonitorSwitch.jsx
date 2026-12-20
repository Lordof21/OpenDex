import React from 'react';
import { SwitchThumb } from '../../ui/Switch.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

/** The panel's one off switch: a labelled pill ("Ölçüm" + the shared switch thumb), one button. Off = the phone is not read
 *  for this panel at all. The same control sits in the full header and in the small "measuring is off" header. */
export default function LoadMonitorSwitch({ on, busy = false, onToggle, className }) {
  const label = on ? t('telemetry.olcumu_kapat') : t('telemetry.olcumu_ac');
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(on)}
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={() => onToggle(!on)}
      className={cn(
        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-background pl-3 pr-1.5 text-[11px] font-semibold outline-none ring-1 ring-border/70 transition-colors',
        'hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60',
        on ? 'text-foreground' : 'text-muted-foreground',
        className,
      )}
    >
      {t('telemetry.olcum')}
      <SwitchThumb checked={on} size="md" />
    </button>
  );
}
