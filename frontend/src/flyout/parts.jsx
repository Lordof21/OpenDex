// The panel's small design kit (after the reference dashboard): a card on the ground, an equal-column switch whose pill
// slides, pill chips that turn to ink when chosen, and a thin slider that applies when let go.
import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { EASE } from '../ui/motion.js';
import { cn } from '../lib/utils.js';

export const CARD = 'rounded-2xl border border-border/70 bg-card shadow-xs';

export function Card({ title, aside, className, children }) {
  return (
    <section aria-label={title} className={cn(CARD, 'shrink-0 p-3', className)}>
      {(title || aside) && (
        <header className="mb-2 flex min-h-6 items-center justify-between gap-2">
          <h2 className="truncate text-[12.5px] font-semibold tracking-[-0.01em]">{title}</h2>
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

/** Equal columns: the pill only ever moves on x. `ink`: the main choice of a screen. An option's `name` is its full name (its
 *  label may be a short one); an `unavailable` one can be pointed at, not chosen. `onHover(value | null)`. */
export function Segmented({ options, value, onChange, onHover, label, ink = false, disabled = false }) {
  const index = options.findIndex((option) => option.value === value);
  return (
    <div role="radiogroup" aria-label={label} className="relative grid auto-cols-fr grid-flow-col rounded-full bg-muted p-[3px]">
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-[3px] left-[3px]" style={{ width: `calc((100% - 6px) / ${options.length})` }}>
        <motion.span
          className={cn('block h-full rounded-full', ink ? 'bg-primary' : 'bg-card shadow-xs', index < 0 && 'opacity-0')}
          initial={false}
          animate={{ x: `${Math.max(0, index) * 100}%` }}
          transition={{ duration: 0.42, ease: EASE.enter }}
        />
      </span>
      {options.map(({ value: option, label: text, name, unavailable = false, icon: Icon }) => {
        const chosen = option === value;
        return (
          <button
            key={String(option)}
            type="button"
            role="radio"
            aria-checked={chosen}
            aria-label={name}
            aria-disabled={unavailable || undefined}
            disabled={disabled}
            onClick={() => { if (!chosen && !unavailable) onChange(option); }}
            {...(onHover ? { onPointerEnter: () => onHover(option), onPointerLeave: () => onHover(null), onFocus: () => onHover(option), onBlur: () => onHover(null) } : {})}
            className={cn(
              'relative flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-[11.5px] font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50',
              unavailable && !chosen && 'cursor-not-allowed opacity-45',
              chosen ? (ink ? 'text-primary-foreground' : 'text-foreground') : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="size-3.5 shrink-0" strokeWidth={2} />}
            <span className="truncate">{text}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Chip({ chosen, onClick, children, disabled = false, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={Boolean(chosen)}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-7 shrink-0 cursor-pointer rounded-full px-3 text-[11.5px] font-semibold tabular-nums outline-none transition-[background-color,color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] disabled:cursor-default disabled:opacity-50',
        chosen ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
      {...props}
    >
      {children}
    </button>
  );
}

const THUMB_PX = 18;   // .fly-range thumb (index.css): its centre travels this much less than the track

/** A range that previews while dragged and applies ONCE when let go (pointer or key): the phone is not asked per step.
 *  A bubble says the value: under the pointer on hover (what pressing there would pick), on the thumb while dragging. */
export function Slider({ value, min, max, step, label, unit, onPreview, onCommit, disabled = false }) {
  const [draft, setDraft] = useState(null);
  const [hover, setHover] = useState(null);
  const [held, setHeld] = useState(false);
  // The applied value arrived from the main window: the draft has done its job.
  useEffect(() => setDraft(null), [value]);
  const shown = draft ?? value;
  const share = (v) => (Math.min(max, Math.max(min, v)) - min) / (max - min);
  const commit = () => {
    setHeld(false);
    if (draft !== null && draft !== value) onCommit(draft);
  };
  const point = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (disabled || !(box.width > THUMB_PX)) return;
    const at = Math.min(1, Math.max(0, (event.clientX - box.left - THUMB_PX / 2) / (box.width - THUMB_PX)));
    setHover(Math.min(max, min + Math.round((at * (max - min)) / step) * step));
  };
  const said = held ? shown : hover;
  return (
    <div className="relative">
      {said != null && (
        <span
          aria-hidden="true"
          data-testid="slider-bubble"
          className="pointer-events-none absolute bottom-full z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-2 text-[11px] font-semibold leading-5 tabular-nums text-primary-foreground shadow-md"
          style={{ left: `calc(${THUMB_PX / 2}px + ${share(said)} * (100% - ${THUMB_PX}px))` }}
        >
          {said} {unit}
        </span>
      )}
      <input
        type="range"
        className="fly-range"
        aria-label={label}
        aria-valuetext={`${shown} ${unit}`}
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        style={{ '--fill': `${share(shown) * 100}%` }}
        onChange={(event) => {
          const next = Number(event.target.value);
          setDraft(next);
          onPreview?.(next);
        }}
        onPointerDown={() => setHeld(true)}
        onPointerMove={point}
        onPointerLeave={() => setHover(null)}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </div>
  );
}
