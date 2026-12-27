// One of the phone's sounds as a tall bar, filled from below. Knobless and safe for the ears: only DRAGGING moves it, by as much
// as the pointer moves; a press anywhere changes nothing. The speaker at its foot silences it (and brings a third back).
import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { ECHO_HOLDOFF_MS, useRelativeDrag } from '../ui/useRelativeDrag.js';
import { t } from '../i18n/index.js';

export default function VolumeBar({ icon: Icon, label, value, max, disabled = false, onChange }) {
  const { trackRef, value: shown, percentage, isDragging, applyValue, sliderProps } = useRelativeDrag({
    value, min: 0, max, step: 1, disabled, onChange, holdoffMs: ECHO_HOLDOFF_MS, anywhere: true, axis: 'y',
  });
  const percent = Math.round(percentage);
  const silent = shown === 0;
  return (
    <div data-tooltip={label} className={cn('relative min-w-0 flex-1', disabled && 'opacity-40')}>
      <div
        ref={trackRef}
        {...sliderProps}
        aria-label={label}
        aria-valuetext={disabled ? t('taskbar.bilinmiyor') : `%${percent}`}
        className={cn('absolute inset-0 touch-none select-none overflow-hidden rounded-[14px] bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring', isDragging ? 'cursor-grabbing' : 'cursor-ns-resize')}
      >
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 bg-primary"
          initial={false}
          animate={{ y: `${100 - percentage}%` }}
          transition={isDragging ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 38, mass: 0.65 }}
        />
        <span aria-hidden="true" className={cn('absolute inset-x-0 top-2 text-center text-[11.5px] font-semibold tabular-nums transition-colors duration-150', percent > 88 ? 'text-primary-foreground' : 'text-muted-foreground')}>
          {disabled ? '—' : `%${percent}`}
        </span>
      </div>
      <button
        type="button"
        disabled={disabled}
        aria-label={silent ? t('common.sesi_ac') : t('taskbar.sesi_kapat')}
        aria-pressed={silent}
        onClick={() => applyValue(silent ? Math.ceil(max / 3) : 0)}
        // A disc of paper: readable wherever the ink ends.
        className="absolute bottom-1.5 left-1/2 grid size-8 -translate-x-1/2 cursor-pointer place-items-center rounded-full bg-popover text-foreground shadow-xs outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-90 disabled:cursor-default"
      >
        <Icon className="size-4" strokeWidth={1.9} />
      </button>
    </div>
  );
}
