import React from 'react';
import { usePanelLook } from './PanelShell.jsx';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { ECHO_HOLDOFF_MS, useRelativeDrag } from '../ui/useRelativeDrag.js';
import { t } from '../i18n/index.js';

// Ses kaydırıcısı: tutamağı yok. Yalnız içinde sağa sola SÜRÜKLENİNCE (göreli) değişir; tıklama hiçbir şey yapmaz —
// değer asla basılan noktaya atlamaz (kulak güvenliği; useRelativeDrag `anywhere`).
// Değer her adımda canlı uygulanır (ses anında duyulur; store 200 ms'de bir telefona gönderir). Bırakınca
// ECHO_HOLDOFF_MS boyunca telefondan dönen gecikmeli `device_volumes_update` yok sayılır: tutamak geri sıçramaz.
//
// Sessize alma iki biçimde: telefon akışlarında düğme DEĞERİ 0'a çeker (Android'de ayrı bir "sessiz" yok); uygulama
// kanallarında (`muted` + `onToggleMute`) düzey korunur, yalnız bayrak değişir — açınca eski düzeye dönülür.
const CAPTION = 'absolute inset-0 flex items-center justify-end pl-9 pr-3.5 text-[11px] font-semibold';

export function MixerRow({
  icon: Icon,
  value,
  max,
  onChange,
  label = t('taskbar.ses_duzeyi'),
  muted: mutedFlag,
  onToggleMute,
  disabled = false,      // its level is not known (yet): nothing to show, nothing to drag
  className,
  pill = false,          // the panels' 48 px row: a 40 px button and a 40 px track, 4 px from the pill's edge, no second frame
  caption,               // whose volume this is, written at the end of the track (only where that could be in doubt)
}) {
  const { trackRef, value: shown, percentage, isDragging, applyValue, sliderProps } = useRelativeDrag({
    value,
    min: 0,
    max,
    step: 1,
    disabled,
    onChange,
    holdoffMs: ECHO_HOLDOFF_MS,
    anywhere: true,
  });
  const percent = Math.round(percentage);
  // The tray panel writes the level inside the track while the pointer is on it. The level in force, not the one under the
  // pointer: a press here never moves it.
  const readout = usePanelLook();
  const muted = onToggleMute ? Boolean(mutedFlag) : shown === 0;
  const glide = isDragging ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 38, mass: 0.65 };
  return (
    <div className={cn('group/mixer flex items-center gap-3 border-b border-border/55 py-2.5 last:border-b-0', disabled && 'opacity-40', className)}>
      <button
        type="button"
        disabled={disabled}
        className={cn(
          'grid shrink-0 place-items-center rounded-full transition-all hover:bg-accent active:scale-95 cursor-pointer disabled:pointer-events-none [&_svg]:size-4',
          pill ? 'size-10 bg-muted' : 'size-9 border border-border/60 bg-background shadow-sm',
          muted && 'bg-muted text-muted-foreground shadow-none'
        )}
        onClick={() => (onToggleMute ? onToggleMute() : applyValue(muted ? Math.ceil(max / 3) : 0))}
        aria-label={muted ? t('common.sesi_ac') : t('taskbar.sesi_kapat')}
        aria-pressed={muted}
      >
        <Icon className="size-4" />
      </button>
      <div
        ref={trackRef}
        {...sliderProps}
        aria-label={label}
        aria-valuetext={disabled ? t('taskbar.bilinmiyor') : `%${percent}`}
        className={cn('mixer-slider group/level relative flex-1 touch-none select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring', pill ? 'h-10' : 'h-8', isDragging ? 'cursor-grabbing' : 'cursor-ew-resize', muted && 'opacity-60')}
      >
        <div className={cn('mixer-track pointer-events-none absolute inset-0 overflow-hidden rounded-full', pill ? 'bg-muted' : 'border border-border/65 bg-background/70')}>
          <motion.div
            className="mixer-level absolute inset-y-0 left-0 rounded-full bg-primary"
            initial={false}
            animate={{ width: `${percentage}%` }}
            transition={glide}
          />
          <div
            className="absolute inset-y-0 left-3 z-10 flex items-center gap-1"
            aria-hidden="true"
          >
            <span
              className={cn(
                'h-2 w-0.5 rounded-full bg-primary-foreground/55',
                percent < 10 && 'bg-muted-foreground/45'
              )}
            />
            <span
              className={cn(
                'h-3 w-0.5 rounded-full bg-primary-foreground/75',
                percent < 14 && 'bg-muted-foreground/55'
              )}
            />
            <span
              className={cn(
                'h-2 w-0.5 rounded-full bg-primary-foreground/55',
                percent < 18 && 'bg-muted-foreground/45'
              )}
            />
          </div>
        </div>
        {caption && (
          // Written twice, the upper one cut to the filled part: the letters stay readable wherever the level ends.
          <span aria-hidden="true" data-testid="mixer-caption" className={cn('pointer-events-none absolute inset-0 z-[15] transition-opacity duration-150', readout && 'group-hover/level:opacity-0 group-focus-visible/level:opacity-0', isDragging && readout && 'opacity-0')}>
            <span className={cn(CAPTION, 'text-muted-foreground')}><span className="truncate">{caption}</span></span>
            <motion.span
              className={cn(CAPTION, 'text-primary-foreground')}
              initial={false}
              animate={{ clipPath: `inset(0 ${100 - percentage}% 0 0)` }}
              transition={glide}
            >
              <span className="truncate">{caption}</span>
            </motion.span>
          </span>
        )}
        {readout && (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute right-3 top-1/2 z-20 -translate-y-1/2 text-[11px] font-semibold tabular-nums opacity-0 transition-opacity duration-150 group-hover/level:opacity-100 group-focus-visible/level:opacity-100',
              isDragging && 'opacity-100',
              percent > 85 ? 'text-primary-foreground' : 'text-muted-foreground',
            )}
          >
            %{percent}
          </span>
        )}
      </div>
    </div>
  );
}

export default MixerRow;
