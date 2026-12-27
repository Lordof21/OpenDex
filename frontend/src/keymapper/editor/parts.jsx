// The small parts that the editor's panels share. Measures: ui/rhythm.js.
import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, ChevronRight, Gamepad2, Keyboard } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { isImeKey } from '../../lib/ime.js';
import { brandOf, padCap } from '../../gamepad/padModel.js';
import { usePadStore } from '../../gamepad/padSource.js';
import { IconButton } from '../../ui/IconButton.jsx';
import { Kick } from '../../ui/Kick.jsx';
import { PrecisionSlider } from '../../ui/PrecisionSlider.jsx';
import { Switch } from '../../ui/Switch.jsx';
import { keyFullName } from '../keycaps.js';
import { roundPosition } from '../model.js';

export const usePadBrand = () => usePadStore((s) => s.connected?.brand ?? brandOf());

/** The top of every panel: the round way back always lies in the same place. */
export function PanelHead({ onBack, children }) {
  return (
    <header className="flex h-10 items-center gap-1.5">
      <IconButton label={t('ui.geri')} className="size-10 bg-muted text-foreground" onClick={onBack}><ArrowLeft /></IconButton>
      {children}
    </header>
  );
}

/**
 * What lies under the head. It scrolls only where the window is too low for it, and the bar has its own place at the edge, so nothing moves
 * sideways when it comes. `above`: px that the panel needs besides (head, tabs, padding); `height`: one height for all pages.
 */
export function Scroll({ above, height, className, children, ...rest }) {
  const room = `calc(var(--body-max, 100vh) - ${above}px)`;
  return (
    <div {...rest} style={height ? { height: `min(${height}px, ${room})` } : { maxHeight: room }} className={cn('panel-scroll -ml-3 -mr-3 overflow-y-auto overflow-x-hidden py-0.5 pl-3 pr-1', className)}>
      {children}
    </div>
  );
}

export function Line({ label, value, children }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <span className="text-[11px] font-medium">{label}</span>
        {value && <span className="text-[11px] tabular-nums text-muted-foreground">{value}</span>}
      </div>
      {children}
    </div>
  );
}

export function SwitchLine({ label, about, checked, onChange }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 px-1">
      <span className="min-w-0">
        <span className="block text-[11.5px] font-medium">{label}</span>
        {about && <span className="block text-[11px] leading-snug text-muted-foreground">{about}</span>}
      </span>
      <Switch checked={checked} onChange={() => onChange(!checked)} label={label} />
    </div>
  );
}

/** A share of the short side, shown in the phone's pixels. */
export function PixelSlider({ field, node, limits, short, label, update }) {
  const low = Math.max(1, Math.round(limits.min * short));
  const high = Math.round(limits.max * short);
  const px = Math.min(high, Math.max(low, Math.round((node[field] ?? limits.def) * short)));
  return (
    <Line label={label} value={`${px} px`}>
      <PrecisionSlider value={px} min={low} max={high} step={1} unit="px" label={label} onChange={(v) => update({ [field]: Math.round((v / short) * 10000) / 10000 }, `size:${node.id}`)} />
    </Line>
  );
}

/** 0–100. Free while typing; Enter or leaving the field applies it, nonsense goes back. */
export function PercentField({ label, value, onCommit }) {
  const shown = (value * 100).toFixed(1);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const parsed = parseFloat(String(text).replace(',', '.'));
    if (Number.isFinite(parsed)) onCommit(roundPosition(parsed / 100));
    else setText(shown);
  };
  return (
    <label className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-full bg-muted px-3 focus-within:ring-2 focus-within:ring-ring">
      <span className="text-[11px] font-semibold text-muted-foreground">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (!isImeKey(e) && e.key === 'Enter') e.currentTarget.blur(); }}
        className="w-full min-w-0 bg-transparent text-right text-[11.5px] tabular-nums outline-none"
      />
      <span className="text-[11px] text-muted-foreground">%</span>
    </label>
  );
}

/** Opens in place what is seldom needed. */
export function More({ label, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-8 w-full cursor-pointer items-center justify-between rounded-full px-3 text-[11.5px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
        {label}
        <ChevronDown className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <div className="space-y-2 pt-1">{children}</div>}
    </div>
  );
}

/**
 * One of a point's two inputs. It says what is assigned; while it waits it breathes, and what has just been assigned kicks once.
 * Pressed, it opens its own page (InputPage.jsx).
 * `side`: 'key' | 'pad'.
 */
export function InputField({ side, value, label, waiting, onPress }) {
  const brand = usePadBrand();
  const Icon = side === 'pad' ? Gamepad2 : Keyboard;
  const full = value && (side === 'pad' ? padCap(value, brand) : keyFullName(value));
  return (
    <button
      type="button"
      data-input={side}
      aria-label={`${label}: ${full || t('keymapper.atanmamis')}`}
      onClick={onPress}
      className={cn(
        'relative flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-full border p-[3px] pr-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        waiting ? 'border-primary' : 'border-border/70 bg-card hover:bg-accent',
      )}
    >
      {waiting && <motion.span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary/15" animate={{ opacity: [0.35, 1, 0.35] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }} />}
      <span className={cn('relative grid size-10 shrink-0 place-items-center rounded-full transition-colors', value ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
        <Kick on={value}><Icon className="size-4" aria-hidden="true" /></Kick>
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
        <span className="block truncate text-[12px] font-semibold">{waiting ? t('keymapper.bas') : full || t('keymapper.atanmamis')}</span>
      </span>
      <ChevronRight className="relative size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}
