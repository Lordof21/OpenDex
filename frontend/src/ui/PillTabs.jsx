// Tabs side by side with a sliding, stretching pill (replaces UnderlineTabs). Same contract: `tabs` [{ id, label, icon, badge }],
// arrow / Home / End keys, roving focus, ids `<idPrefix>-tab-<id>` / `<idPrefix>-pane-<id>`.
// `stacked`: icon above the label, for five tabs in a narrow panel.
import React, { useRef } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { useSlidingPill } from './useSlidingPill.js';

const STEP = { ArrowRight: 1, ArrowLeft: -1 };

/** Icon + label. The copy on the pill writes its label with CSS (`content: attr()`), so the text is in the DOM only once. */
function Face({ tab, copy }) {
  const Icon = tab.icon;
  return (
    <>
      {React.isValidElement(Icon) ? Icon : Icon && <Icon className="size-3.5 shrink-0" strokeWidth={2} />}
      {copy
        ? <span data-text={tab.label} className="max-w-full truncate before:content-[attr(data-text)]" />
        : <span className="max-w-full truncate">{tab.label}</span>}
      {tab.badge && <span aria-hidden="true" className="absolute right-1.5 top-1 size-1.5 rounded-full bg-warning" />}
    </>
  );
}

export function PillTabs({ tabs, active, onChange, idPrefix, label, stacked = false, className, transition }) {
  const track = useRef(null);
  const layoutKey = tabs.map((tab) => `${tab.id}:${tab.label}`).join('|');
  const { clipPath, opacity } = useSlidingPill(track, active, { radius: stacked ? 12 : 999, layoutKey, transition });
  const columns = { gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` };
  const item = cn(
    'relative flex min-w-0 items-center justify-center font-semibold',
    stacked ? 'h-11 flex-col gap-0.5 rounded-xl px-1 text-[10px] leading-3' : 'h-8 gap-1.5 rounded-full px-2 text-[11px]',
  );

  const onKeyDown = (event) => {
    const at = tabs.findIndex((tab) => tab.id === active);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
        : STEP[event.key] ? (at + STEP[event.key] + tabs.length) % tabs.length
          : null;
    if (next === null) return;
    event.preventDefault();
    onChange(tabs[next].id);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={track}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('relative grid shrink-0 gap-0.5 bg-muted p-1', stacked ? 'rounded-2xl' : 'rounded-full', className)}
      style={columns}
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-pane-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            data-pill-item=""
            data-pill-active={selected}
            className={cn(item, 'cursor-pointer outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring', selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            <Face tab={tab} />
          </button>
        );
      })}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 grid gap-0.5 bg-primary p-1 text-primary-foreground"
        style={{ ...columns, clipPath, opacity }}
      >
        {tabs.map((tab) => (
          <span key={tab.id} className={item}><Face tab={tab} copy /></span>
        ))}
      </motion.div>
    </div>
  );
}

export default PillTabs;
