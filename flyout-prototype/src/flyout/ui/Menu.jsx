// Panel içi açılır menü (⋯ menüsü, sağ tık menüsü, pencere seçici). Konumu çağıran verir (`style`), menü kendini
// klavyeyle yönetir: ↑/↓/Home/End gezinir, ↵/Boşluk seçer, Esc kapatır ve odağı tetikleyiciye geri verir.
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '../../lib/cn.js';

export function Menu({ items, onClose, label, style, origin = 'top right', triggerRef, width = 224 }) {
  const rootRef = useRef(null);
  const buttons = useRef([]);
  const actionable = items.map((it, i) => (it.separator || it.heading || it.note || it.disabled ? -1 : i)).filter((i) => i >= 0);

  useEffect(() => {
    buttons.current[actionable[0]]?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onDown = (event) => {
      if (rootRef.current?.contains(event.target) || triggerRef?.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [onClose, triggerRef]);

  const close = (refocus = true) => {
    onClose();
    if (refocus) triggerRef?.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event) => {
    const at = actionable.indexOf(buttons.current.findIndex((b) => b === document.activeElement));
    const go = (n) => buttons.current[actionable[(n + actionable.length) % actionable.length]]?.focus();
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(actionable.length - 1);
    else if (event.key === 'Escape') close();
    else if (event.key === 'Tab') {
      close();
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <motion.div
      ref={rootRef}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.12, ease: [0, 0, 0, 1] } }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.08 } }}
      style={{ ...style, width, transformOrigin: origin }}
      className="absolute z-50 rounded-[8px] border border-border/80 bg-popover p-1 shadow-[0_16px_40px_-8px_rgb(0_0_0/0.28),0_2px_8px_rgb(0_0_0/0.08)]"
    >
      {items.map((item, i) => {
        if (item.separator) return <div key={`sep-${i}`} role="separator" className="mx-2 my-1 h-px bg-border/70" />;
        if (item.note)
          return (
            <p key={`n-${i}`} className="mx-1 mt-1 rounded-[5px] bg-flyout-card px-2 py-1.5 text-[10px] leading-[14px] text-muted-foreground">
              {item.note}
            </p>
          );
        if (item.heading)
          return (
            <div key={`h-${i}`} className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
              {item.heading}
            </div>
          );
        const Icon = item.icon;
        const isRadio = item.checked !== undefined;
        return (
          <button
            key={item.id}
            ref={(el) => (buttons.current[i] = el)}
            type="button"
            role={isRadio ? 'menuitemradio' : 'menuitem'}
            aria-checked={isRadio ? item.checked : undefined}
            disabled={item.disabled}
            tabIndex={-1}
            onClick={() => {
              close(false);
              item.onSelect?.();
            }}
            className={cn(
              'flex min-h-8 w-full items-center gap-2.5 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] font-medium outline-none transition-colors duration-100',
              'hover:bg-accent/55 focus-visible:bg-accent/70 disabled:pointer-events-none disabled:opacity-45',
              item.tone === 'danger' ? 'text-destructive' : 'text-foreground',
            )}
          >
            {item.glyph ?? (Icon && <Icon className={cn('size-[15px] shrink-0', item.tone === 'danger' ? '' : 'text-muted-foreground')} strokeWidth={1.9} />)}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.label}</span>
              {item.sub && <span className="block truncate text-[10.5px] font-normal text-muted-foreground">{item.sub}</span>}
            </span>
            {item.hint && <span className="shrink-0 text-[10.5px] font-normal text-muted-foreground">{item.hint}</span>}
            {item.dot && <span className="size-1.5 shrink-0 rounded-full bg-[oklch(0.61_0.16_245)]" aria-label="yeni" />}
            {isRadio && item.checked && <Check className="size-[14px] shrink-0" strokeWidth={2.4} />}
          </button>
        );
      })}
    </motion.div>
  );
}
