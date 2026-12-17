// "PC | İkisi | Telefon" tarzı hap segment.
// semantics="radio"  → role="radiogroup"/"radio" + aria-checked (RouteSelector; appAudioUi testi radio arar)
// semantics="toggle" → role="group" + aria-pressed (QuickSettings OutputSelector; aynı ekranda radio çakışmasın)
// audioRouting `RouteSelector`, QuickSettings `OutputSelector`, DexSettings `DexSegment` (tema) yerine.
import React, { useId } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import { cn } from '../lib/utils.js';

const ITEM_SIZE = {
  sm: 'h-6 gap-1 px-2.5 text-[10.5px] font-semibold [&_svg]:size-3',
  md: 'h-7 gap-1 px-3 text-[11px] font-semibold [&_svg]:size-3.5',
};

export function SegmentedControl({
  options, // [{ value, label, icon?, title? }]
  value,
  onChange,
  label, // grubun erişilebilir adı
  semantics = 'radio',
  size = 'sm',
  stopPropagation = false, // pencere başlığı popover'ında tıklama pencereyi odaklamasın
  stretch = false, // segmentler kutunun tamamına eşit yayılır (dar yerde metin kısalır)
  columns, // verilirse segmentler bu kadar sütunlu ızgaraya dizilir (tek sıraya sığmayan yerde)
  className,
}) {
  // The chosen segment's ink slides to the next one pressed (the panels' language); one id per control.
  const ink = useId();
  return (
    <LayoutGroup id={ink}>
    <div
      role={semantics === 'radio' ? 'radiogroup' : 'group'}
      aria-label={label}
      className={cn('flex shrink-0 items-center gap-0.5 rounded-full bg-background p-0.5', columns && 'grid rounded-2xl', className)}
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {options.map(({ value: v, label: text, icon: Icon, title, disabled }, index) => {
        const active = value === v;
        // The outer segments' tooltips open inward (a control often sits against a panel edge, where a centred one is cut off).
        const tooltipAlign = !title || options.length < 2 ? undefined : index === 0 ? 'start' : index === options.length - 1 ? 'end' : undefined;
        return (
          <button
            key={String(v)}
            type="button"
            role={semantics === 'radio' ? 'radio' : undefined}
            aria-checked={semantics === 'radio' ? active : undefined}
            aria-pressed={semantics === 'radio' ? undefined : active}
            data-tooltip={title || undefined}
            data-tooltip-align={tooltipAlign}
            disabled={disabled || undefined}
            onPointerDown={stopPropagation ? (e) => e.stopPropagation() : undefined}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
              if (!active && !disabled) onChange(v);
            }}
            className={cn(
              'relative flex items-center rounded-full transition-colors duration-200 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
              ITEM_SIZE[size] || ITEM_SIZE.sm,
              // Spread over the whole width: each segment's own padding would cut its name (six of them in a 300 px Hub).
              stretch && 'min-w-0 flex-1 justify-center px-1',
              active ? 'z-10 text-primary-foreground' : 'z-0 text-muted-foreground hover:bg-accent/60 hover:text-foreground disabled:hover:bg-transparent',
            )}
          >
            {active && <motion.span layoutId="segment-ink" aria-hidden="true" className="absolute inset-0 rounded-full bg-primary" transition={{ type: 'spring', stiffness: 460, damping: 36 }} />}
            {Icon && <Icon strokeWidth={2} className="relative" />}
            <span className={cn('relative', stretch && 'truncate')}>{text}</span>
          </button>
        );
      })}
    </div>
    </LayoutGroup>
  );
}

export default SegmentedControl;
