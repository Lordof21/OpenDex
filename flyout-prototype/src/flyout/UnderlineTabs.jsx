// Altı çizgili sekme çubuğu. DexSettings'teki DexTabs'ın ortaklaştırılmış hâli: gerçek üründe `ui/UnderlineTabs.jsx`
// olur ve ikisi de bunu kullanır (FLYOUT_TASARIMI.md §14). ←/→/Home/End gezinir; yalnız seçili sekme Tab sırasındadır.
import { motion } from 'framer-motion';
import { forwardRef } from 'react';
import { cn } from '../lib/cn.js';

export const UnderlineTabs = forwardRef(function UnderlineTabs({ tabs, active, onChange, idPrefix, label }, ref) {
  const onKeyDown = (event) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const at = tabs.findIndex((t) => t.id === active);
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[next].id);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="grid shrink-0 border-b border-border/70 px-2"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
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
            aria-label={tab.ariaLabel}
            aria-controls={`${idPrefix}-pane-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            title={tab.title}
            className={cn(
              'fly-focus-inset relative flex h-10 min-w-0 items-center justify-center gap-1.5 px-1.5 text-[11.5px] font-semibold transition-colors duration-150',
              selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className={cn('flex shrink-0 items-center transition-opacity', selected ? 'opacity-100' : 'opacity-80')}>{tab.icon}</span>
            <span className="truncate">{tab.label}</span>
            {tab.badge && (
              <span className="size-1.5 shrink-0 rounded-full bg-warning" role="img" aria-label={tab.badge} title={tab.badge} />
            )}
            {selected && (
              <motion.span
                layoutId={`${idPrefix}-tab-indicator`}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-primary"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
});
