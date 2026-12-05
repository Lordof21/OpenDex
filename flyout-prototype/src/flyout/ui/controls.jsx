// Panelin küçük denetimleri. Hepsi klavyeyle çalışır ve doğru ARIA rolünü taşır.
import { motion } from 'framer-motion';
import { forwardRef, useRef } from 'react';
import { cn } from '../../lib/cn.js';

/**
 * Bölmeli düğme (radyo grubu). `variant="strong"`: seçili parça siyah dolgulu — panelde YALNIZ mod anahtarı kullanır.
 * `variant="subtle"`: seçili parça kart zemininde, gölgeli (Konum, Ses).
 */
export function Segmented({ options, value, onChange, ariaLabel, layoutId, variant = 'subtle', size = 'md', disabled, busy }) {
  const refs = useRef([]);
  const index = options.findIndex((o) => o.value === value);
  const onKeyDown = (event) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = (Math.max(index, 0) + keys[event.key] + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  const strong = variant === 'strong';
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      onKeyDown={onKeyDown}
      className={cn(
        'relative grid rounded-[8px] p-[3px]',
        strong ? 'bg-accent/70' : 'bg-accent/45',
        disabled && 'pointer-events-none opacity-50',
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option, i) => {
        const selected = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (index < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              // Yükseklik: md 26 px (iz 32), lg 34 px (iz 40). İç köşe 5 px = dış 8 px − 3 px iç boşluk (paralel köşeler).
              'fly-focus relative z-0 flex min-w-0 items-center justify-center gap-1.5 rounded-[5px] font-semibold transition-colors duration-150',
              size === 'lg' ? 'h-[34px] text-[12px]' : 'h-[26px] text-[11.5px]',
              selected
                ? strong
                  ? 'text-primary-foreground'
                  : 'text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {selected && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                className={cn(
                  'absolute inset-0 -z-10 rounded-[5px]',
                  strong ? 'bg-primary shadow-[0_1px_2px_rgb(0_0_0/0.18)]' : 'bg-flyout shadow-[0_1px_2px_rgb(0_0_0/0.1),0_0_0_1px_rgb(0_0_0/0.04)]',
                )}
                aria-hidden="true"
              />
            )}
            {Icon && <Icon className={size === 'lg' ? 'size-4' : 'size-[14px]'} strokeWidth={selected ? 2.1 : 1.8} />}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
      {busy && (
        <span className="pointer-events-none absolute inset-x-2 -bottom-[5px] h-[2px] overflow-hidden rounded-full bg-accent" aria-hidden="true">
          <motion.span
            className="absolute inset-y-0 w-1/3 rounded-full bg-primary"
            initial={{ x: '-100%' }}
            animate={{ x: '300%' }}
            transition={{ repeat: Infinity, duration: 0.9, ease: 'easeInOut' }}
          />
        </span>
      )}
    </div>
  );
}

/** Aç/kapa anahtarı. */
export function Switch({ checked, onChange, label, disabled, describedBy }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'fly-focus relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 disabled:opacity-45',
        checked ? 'bg-primary' : 'bg-accent',
      )}
    >
      <span
        className={cn(
          'absolute left-[3px] size-[14px] rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-transform duration-150',
          checked ? 'translate-x-4 bg-primary-foreground' : 'translate-x-0 bg-card',
        )}
      />
    </button>
  );
}

/** Sürgü (doğal range girişi). */
export function Slider({ value, onChange, label, disabled, step = 1 }) {
  return (
    <input
      type="range"
      min={0}
      max={100}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={label}
      aria-valuetext={`%${value}`}
      onChange={(e) => onChange(Number(e.target.value))}
      className="fly-range"
      style={{ '--val': `${value}%` }}
    />
  );
}

/** Yalnız simgeden oluşan sakin düğme (başlıktaki ⋯ gibi). */
export const IconButton = forwardRef(function IconButton({ label, children, className, active, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'fly-focus inline-flex size-8 items-center justify-center rounded-[6px] text-muted-foreground transition-colors duration-150 hover:bg-accent/60 hover:text-foreground',
        active && 'bg-accent/70 text-foreground',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

/** Yazılı, hafif çerçeveli ikincil düğme. */
export function QuietButton({ icon: Icon, children, className, ...rest }) {
  return (
    <button
      type="button"
      className={cn(
        'fly-focus inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[6px] border border-border/80 bg-flyout px-2.5 text-[11.5px] font-semibold text-foreground transition-colors duration-150 hover:bg-accent/45 disabled:pointer-events-none disabled:opacity-45',
        className,
      )}
      {...rest}
    >
      {Icon && <Icon className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={1.9} />}
      <span className="truncate">{children}</span>
    </button>
  );
}

export function SectionLabel({ children, right, id }) {
  return (
    <div className="mb-2 flex h-3 items-center justify-between">
      <h3 id={id} className="section-label">
        {children}
      </h3>
      {right}
    </div>
  );
}
