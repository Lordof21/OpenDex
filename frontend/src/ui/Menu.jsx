// Bağlam / açılır menü parçaları (Desktop.jsx MenuLabel/MenuSeparator/MenuRow buraya taşındı).
// Açılış animasyonu framer-motion ile: eski "animate-in fade-in zoom-in-95" sınıfları Tailwind v3'te CSS üretmiyordu.
import React, { forwardRef, useCallback, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { menuVariants } from './motion.js';
import { rovingKeys } from './rovingKeys.js';

// `surfaceRef`: AnimatePresence'in doğrudan çocuğuna `ref` verilmez — framer-motion bunu props.ref olarak da okur ve React 18.3 dev'de
// "`ref` is not a prop" uyarısı basar. AnimatePresence içinde yüzeye erişmek için `ref` yerine `surfaceRef` kullanılır.
export const MenuSurface = forwardRef(function MenuSurface({ className, children, surfaceRef, onKeyDown, ...props }, ref) {
  const own = useRef(null);
  const setRef = useCallback((node) => {
    own.current = node;
    for (const target of [surfaceRef, ref]) {
      if (typeof target === 'function') target(node);
      else if (target) target.current = node;
    }
  }, [surfaceRef, ref]);
  // Opened (by the mouse or by the ContextMenu key): the keyboard must be able to enter it. Focus lands on the surface itself;
  // the first arrow press moves to an item.
  useEffect(() => {
    if (own.current && !own.current.contains(document.activeElement)) own.current.focus({ preventScroll: true });
  }, []);
  return (
    <motion.div
      ref={setRef}
      role="menu"
      tabIndex={-1}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        rovingKeys(event, '[role="menuitem"]');
      }}
      variants={menuVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className={cn('overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-window outline-none backdrop-blur-2xl', className)}
      {...props}
    >
      {children}
    </motion.div>
  );
});

export function MenuLabel({ children }) {
  return <p className="truncate px-2 py-1 text-[11.5px] font-semibold text-muted-foreground">{children}</p>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-border" role="separator" />;
}

export function MenuItem({ icon, label, hint, active, destructive, right, onClick, className, ...aria }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        'flex min-h-8 w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent',
        destructive && 'text-destructive hover:bg-destructive/10 hover:text-destructive',
        className,
      )}
      {...aria}
    >
      {icon && <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="max-w-[96px] shrink-0 truncate text-[10.5px] text-muted-foreground">{hint}</span>}
      {right}
      {active && <Check className="size-3.5 shrink-0 text-primary" />}
    </button>
  );
}
