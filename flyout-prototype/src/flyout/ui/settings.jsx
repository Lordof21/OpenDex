// Ayar parçaları — Hızlı DeX'tekilerin (ui/Choice, Card.SettingsGroup, Readout, PrecisionSlider) panel boyutlu karşılıkları.
import { Check, Minus, Plus, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';

/** Başlık + sağda güncel değer + içerik. */
export function SettingsGroup({ icon: Icon, title, value, children, disabled, id, ...rest }) {
  return (
    <section aria-labelledby={id} className={cn('rounded-[8px] border border-border/60 bg-flyout-card p-3', disabled && 'opacity-55')} {...rest}>
      <div className="mb-2.5 flex h-4 min-w-0 items-center gap-2">
        {Icon && <Icon className="size-[14px] shrink-0 text-muted-foreground" strokeWidth={2} />}
        <h4 id={id} className="min-w-0 flex-1 truncate text-[11.5px] font-semibold">
          {title}
        </h4>
        {value != null && <span className="max-w-[55%] shrink-0 truncate text-right font-mono text-[10px] text-muted-foreground" title={String(value)}>{value}</span>}
      </div>
      {children}
    </section>
  );
}

/** Seçenek ızgarası (radyo grubu). `isActive` verilirse onu kullanır (ör. Oto seçiliyken hiçbir hazır değer seçili değil). */
export function ChoiceGrid({ options, value, onChange, columns = 3, isActive, label, disabled }) {
  const refs = useRef([]);
  const activeAt = options.findIndex((o) => (isActive ? isActive(o) : o.value === value));
  const onKeyDown = (event) => {
    const keys = { ArrowRight: 1, ArrowDown: columns, ArrowLeft: -1, ArrowUp: -columns };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const from = refs.current.indexOf(document.activeElement);
    const next = Math.max(0, Math.min(options.length - 1, (from < 0 ? 0 : from) + keys[event.key]));
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
      className={cn('grid gap-1', disabled && 'pointer-events-none')}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map((option, i) => {
        const active = i === activeAt;
        return (
          <button
            key={String(option.value)}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (activeAt < 0 && i === 0) ? 0 : -1}
            title={option.title ?? (option.hint ? `${option.label} · ${option.hint}` : option.label)}
            onClick={() => onChange(option.value)}
            className={cn(
              'fly-focus relative flex min-h-9 min-w-0 flex-col items-center justify-center rounded-[6px] px-1 py-1 text-center transition-[background-color,box-shadow] duration-100',
              active
                ? 'bg-flyout shadow-[inset_0_0_0_1.5px_var(--primary),0_1px_2px_rgb(0_0_0/0.08)]'
                : 'bg-flyout/60 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--border)_80%,transparent)] hover:bg-flyout',
            )}
          >
            <span className={cn('w-full truncate text-[11px] leading-[14px]', active ? 'font-bold' : 'font-semibold text-foreground/90')}>{option.label}</span>
            {option.hint && <span className="w-full truncate text-[9.5px] leading-[12px] text-muted-foreground">{option.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Üç değerlik canlı gösterge (Etkin DPI · En küçük genişlik · Kip gibi). */
export function Readout({ items }) {
  return (
    <div className="grid grid-cols-3 divide-x divide-border/60 rounded-[8px] border border-border/60 bg-flyout-card" aria-live="polite">
      {items.map((item) => (
        <div key={item.label} className="min-w-0 px-2.5 py-2">
          <div className="truncate text-[9.5px] font-bold uppercase tracking-[0.05em] text-muted-foreground">{item.label}</div>
          <div className="mt-0.5 flex items-baseline gap-1 truncate">
            <span className="text-[15px] font-bold tabular-nums leading-5">{item.value}</span>
            {item.unit && <span className="text-[10px] font-semibold text-muted-foreground">{item.unit}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Açıklamalı anahtar satırı. */
export function SwitchRow({ icon: Icon, title, description, checked, onChange, disabled }) {
  const id = useRef(`sw-${Math.random().toString(36).slice(2)}`).current;
  return (
    <div className={cn('flex min-h-11 items-center gap-2.5 px-2.5 py-2', disabled && 'opacity-50')}>
      {Icon && <Icon className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={1.9} />}
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] font-semibold leading-4">{title}</p>
        {description && (
          <p id={id} className="text-[10px] leading-[13px] text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        aria-describedby={description ? id : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('fly-focus relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150', checked ? 'bg-primary' : 'bg-accent')}
      >
        <span
          className={cn(
            'absolute left-[3px] size-[14px] rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-transform duration-150',
            checked ? 'translate-x-4 bg-primary-foreground' : 'translate-x-0 bg-card',
          )}
        />
      </button>
    </div>
  );
}

export function Note({ children, tone = 'muted', className }) {
  return (
    <p
      className={cn(
        'text-[10px] leading-[14px]',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'dashed' && 'rounded-[6px] border border-dashed border-border px-2.5 py-2 text-muted-foreground',
        tone === 'warning' && 'rounded-[6px] bg-warning/15 px-2.5 py-2 text-warning-text',
        className,
      )}
    >
      {children}
    </p>
  );
}

const HOLD_DELAY = 300;
const HOLD_REPEAT = 75;

/**
 * Hassas kaydırıcı (Hızlı DeX ile aynı davranış): Oto düğmesi · − / + (basılı tutunca tekrarlar) · GÖRELİ sürükleme
 * (izden tutunca değer zıplamaz, olduğu yerden kayar). Değer jest bitince TEK kez uygulanır (`onCommit`); Esc iptal eder.
 */
export function PrecisionSlider({ value, min, max, step = 1, auto, onCommit, onAuto, onAutoContextMenu, autoSuffix, autoHint, label, unit, ticks = [], disabled }) {
  const [draft, setDraft] = useState(null);
  const draftRef = useRef(null);
  const drag = useRef(null);
  const hold = useRef({});
  const shown = draft ?? value;
  const pct = ((shown - min) / (max - min)) * 100;

  const snap = (v) => Math.max(min, Math.min(max, Math.round(v / step) * step));
  const setD = (v) => {
    draftRef.current = v;
    setDraft(v);
  };
  const finish = (commit = true) => {
    const v = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    drag.current = null;
    if (commit && v != null && v !== value) onCommit(v);
  };
  useEffect(() => () => {
    clearTimeout(hold.current.t);
    clearInterval(hold.current.i);
  }, []);

  const startHold = (dir) => {
    const nudge = () => setD(snap((draftRef.current ?? value) + dir * step));
    nudge();
    hold.current.t = setTimeout(() => {
      hold.current.i = setInterval(nudge, HOLD_REPEAT);
    }, HOLD_DELAY);
  };
  const stopHold = () => {
    clearTimeout(hold.current.t);
    clearInterval(hold.current.i);
    if (draftRef.current != null) finish(true);
  };

  const trackProps = {
    role: 'slider',
    tabIndex: disabled ? -1 : 0,
    'aria-label': label,
    'aria-valuemin': min,
    'aria-valuemax': max,
    'aria-valuenow': shown,
    'aria-valuetext': `${shown} ${unit}${auto ? ' (Oto)' : ''}`,
    'aria-disabled': disabled || undefined,
    onPointerDown: (e) => {
      if (disabled || e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { x: e.clientX, v: shown, w: e.currentTarget.getBoundingClientRect().width || 1 };
      setD(shown);
    },
    onPointerMove: (e) => {
      if (!drag.current) return;
      setD(snap(drag.current.v + ((e.clientX - drag.current.x) / drag.current.w) * (max - min)));
    },
    onPointerUp: () => drag.current && finish(true),
    onPointerCancel: () => finish(false),
    onKeyDown: (e) => {
      if (disabled) return;
      if (e.key === 'Escape' && drag.current) {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
        return;
      }
      const big = step * 10;
      const map = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big };
      let next = null;
      if (e.key in map) next = snap(value + map[e.key]);
      else if (e.key === 'Home') next = min;
      else if (e.key === 'End') next = max;
      if (next == null) return;
      e.preventDefault();
      if (next !== value) onCommit(next);
    },
  };

  return (
    <div className={cn('flex items-center gap-1.5', disabled && 'pointer-events-none opacity-50')}>
      {onAuto && (
        <button
          type="button"
          onClick={onAuto}
          onContextMenu={onAutoContextMenu}
          aria-pressed={auto}
          aria-haspopup={onAutoContextMenu ? 'menu' : undefined}
          title={autoHint}
          className={cn(
            'fly-focus flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[11px] font-semibold transition-colors active:scale-[0.97]',
            auto ? 'bg-primary text-primary-foreground' : 'border border-border/70 bg-flyout text-muted-foreground hover:text-foreground',
          )}
        >
          {auto ? <Check className="size-3.5" strokeWidth={2.6} /> : <Sparkles className="size-3.5" strokeWidth={2} />}
          Oto
          {autoSuffix && <span className="text-[10px] font-medium opacity-80">· {autoSuffix}</span>}
        </button>
      )}
      <StepButton label="Azalt" disabled={shown <= min} onStart={() => startHold(-1)} onStop={stopHold}>
        <Minus className="size-3.5" strokeWidth={2.4} />
      </StepButton>
      <div {...trackProps} className="fly-focus group relative flex h-8 min-w-0 flex-1 cursor-grab touch-none items-center rounded-[4px] active:cursor-grabbing">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-accent/80">
          <div className={cn('absolute inset-y-0 left-0 rounded-full', auto ? 'bg-primary/35' : 'bg-primary', draft == null && 'transition-[width] duration-150')} style={{ width: `${pct}%` }} />
          {ticks.map((t) => {
            const tp = ((t - min) / (max - min)) * 100;
            return (
              <span
                key={t}
                className={cn('absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full', tp <= pct ? 'bg-primary-foreground/70' : 'bg-muted-foreground/35')}
                style={{ left: `${tp}%` }}
              />
            );
          })}
        </div>
        <span
          className={cn(
            'absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-flyout shadow-[0_1px_3px_rgb(0_0_0/0.3)] transition-transform duration-100',
            auto ? 'bg-muted-foreground' : 'bg-primary',
            draft != null ? 'scale-110' : 'group-hover:scale-105',
          )}
          style={{ left: `${pct}%` }}
        />
        {draft != null && (
          <span
            className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-[4px] bg-primary px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary-foreground shadow"
            style={{ left: `${pct}%` }}
          >
            {shown} {unit}
          </span>
        )}
      </div>
      <StepButton label="Artır" disabled={shown >= max} onStart={() => startHold(1)} onStop={stopHold}>
        <Plus className="size-3.5" strokeWidth={2.4} />
      </StepButton>
    </div>
  );
}

function StepButton({ label, disabled, onStart, onStop, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        onStart();
      }}
      onPointerUp={onStop}
      onPointerLeave={onStop}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!e.repeat) onStart();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onStop();
      }}
      className="fly-focus grid size-8 shrink-0 place-items-center rounded-[6px] border border-border/70 bg-flyout text-muted-foreground transition-[color,transform] hover:text-foreground active:scale-90 disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}
