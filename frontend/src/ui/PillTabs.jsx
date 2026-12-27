// Tabs side by side with a sliding, stretching pill. `tabs` [{ id, label, icon, badge }],
// arrow / Home / End keys, roving focus, ids `<idPrefix>-tab-<id>` / `<idPrefix>-pane-<id>`.
// `stacked`: icon above the label, for five tabs in a narrow panel. `dock`: the phone app's bar, a round capsule 56 px high whose host
// draws the ground (flyout/Dock.jsx).
import React, { useImperativeHandle, useRef } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';
import { Kick } from './Kick.jsx';
import { useSlidingPill } from './useSlidingPill.js';

const STEP = { ArrowRight: 1, ArrowLeft: -1 };

/** Icon + label. The copy on the pill writes its label with CSS (`content: attr()`), so the text is in the DOM only once. */
function Face({ tab, copy, dock, on }) {
  const Icon = tab.icon;
  const drawn = React.isValidElement(Icon) ? Icon : Icon && <Icon className={cn('shrink-0', dock ? 'size-5' : 'size-3.5')} strokeWidth={dock ? 1.9 : 2} />;
  return (
    <>
      {dock ? <Kick on={on} className="grid h-[22px] place-items-center">{drawn}</Kick> : drawn}
      {copy
        ? <span data-text={tab.label} className="max-w-full truncate before:content-[attr(data-text)]" />
        : <span className="max-w-full truncate">{tab.label}</span>}
      {tab.badge && <span aria-hidden="true" className="absolute right-1.5 top-1 size-1.5 rounded-full bg-warning" />}
    </>
  );
}

export function PillTabs({ tabs, active, onChange, idPrefix, label, stacked = false, dock = false, pill = null, className, transition }) {
  const track = useRef(null);
  const layoutKey = tabs.map((tab) => `${tab.id}:${tab.label}`).join('|');
  const { clipPath, opacity, slideTo, release } = useSlidingPill(track, active, { radius: stacked ? 12 : 999, layoutKey, transition });
  // `pill`: a ref through which the host moves it under a finger.
  useImperativeHandle(pill, () => ({ slideTo, release }), [slideTo, release]);
  const columns = { gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` };
  const item = cn(
    'relative flex min-w-0 items-center justify-center font-semibold',
    dock ? 'h-[46px] flex-col gap-0.5 rounded-full px-1 text-[11px] leading-[13px]' : stacked ? 'h-11 flex-col gap-0.5 rounded-xl px-1 text-[11px] leading-3' : 'h-8 gap-1.5 rounded-full px-2 text-[11px]',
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
      className={cn('relative grid shrink-0 gap-0.5 p-1', !dock && 'bg-muted', stacked ? 'rounded-2xl' : 'rounded-full', className)}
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
            <Face tab={tab} dock={dock} on={selected} />
          </button>
        );
      })}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 grid gap-0.5 bg-primary p-1 text-primary-foreground"
        style={{ ...columns, clipPath, opacity }}
      >
        {tabs.map((tab) => (
          <span key={tab.id} className={item}><Face tab={tab} copy dock={dock} on={tab.id === active} /></span>
        ))}
      </motion.div>
    </div>
  );
}

export default PillTabs;
