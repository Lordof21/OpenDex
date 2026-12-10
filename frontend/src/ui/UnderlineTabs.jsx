import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '../lib/utils.js';

const STEP = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * A tab bar with a sliding underline: arrow / Home / End keys, roving focus. `tabs`: [{ id, label, icon, badge }] where
 * `icon` is a lucide component or a ready element. Tab ids are `<idPrefix>-tab-<id>`, panels `<idPrefix>-pane-<id>`.
 */
export function UnderlineTabs({ tabs, active, onChange, idPrefix, label, className, tabClassName }) {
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
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn('grid', className)} style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        const Icon = tab.icon;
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
            className={cn(
              'relative flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1 text-[10px] font-semibold outline-none transition-colors focus-visible:bg-accent/60',
              selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              typeof tabClassName === 'function' ? tabClassName(index) : tabClassName,
            )}
          >
            {React.isValidElement(Icon) ? Icon : Icon && <Icon className="size-3.5 shrink-0" strokeWidth={selected ? 2.2 : 1.8} />}
            <span className="truncate">{tab.label}</span>
            {tab.badge && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />}
            {selected && (
              <motion.span
                layoutId={`${idPrefix}-tab-indicator`}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

export default UnderlineTabs;
