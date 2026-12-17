// A "pick one" field in the shared language: a round pill that opens a menu card, in place of the browser's <select> (whose list is the
// system's own, unstyled, and cannot be themed). The card is the menu surface of ui/Menu.jsx — 16 px corners, 44 px rows would be
// too tall for a plain list, so rows are the menu's own (32 px, rounded, check on the chosen one) — carried to <body> so a dialog's
// overflow cannot clip it, above modals (Z_INDEX.flyoutNested). Arrow keys move between rows, Enter / click chooses, Esc or a press outside closes
// and gives the focus back to the pill.
//
//   inline   inside a card whose row already says what the field is for: the label is for screen readers only, the pill is 32 px
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { MenuItem, MenuSurface } from './Menu.jsx';
import { placeFloating } from './menuPosition.js';
import { Z_INDEX } from './zIndex.js';
import { useDismiss } from '../lib/useDismiss.js';
import { cn } from '../lib/utils.js';

const MENU_MAX_H = 264;

function Options({ anchor, width, options, value, onPick, onClose, label }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    const box = anchor.getBoundingClientRect();
    const height = Math.min(MENU_MAX_H, ref.current?.offsetHeight || options.length * 32 + 8);
    const at = placeFloating({ anchor, width, height, vw: window.innerWidth, vh: window.innerHeight });
    setPos({ top: at.top, left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) });
  }, [anchor, width, options.length]);
  useDismiss(onClose, { inside: [ref, { current: anchor }], closeOn: ['resize'] });
  useEffect(() => {
    (ref.current?.querySelector('[aria-current="true"]') || ref.current?.querySelector('[role="menuitem"]'))?.focus?.();
  }, [pos]);
  return createPortal(
    <div data-taskbar-portal="" className="fixed" style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, zIndex: Z_INDEX.flyoutNested }}>
      <MenuSurface surfaceRef={ref} aria-label={label} className="max-h-[264px] overflow-y-auto rounded-2xl p-1.5 dex-scroll">
        {options.map((option) => (
          <MenuItem
            key={option.value}
            label={option.label}
            active={String(option.value) === String(value)}
            aria-current={String(option.value) === String(value) ? 'true' : undefined}
            className="min-h-9 rounded-xl px-2.5"
            onClick={() => onPick(option.value)}
          />
        ))}
      </MenuSurface>
    </div>,
    document.body,
  );
}

export function SelectPill({ label, value, onChange, options, inline = false, className }) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const [width, setWidth] = useState(0);
  const id = useId();
  const current = options.find((option) => String(option.value) === String(value));

  const toggle = () => {
    setWidth(Math.max(160, button.current?.offsetWidth || 0));
    setOpen((was) => !was);
  };
  const close = () => {
    setOpen(false);
    button.current?.focus?.({ preventScroll: true });
  };

  return (
    <div className={cn('flex min-w-0 flex-1 flex-col gap-1 px-0.5 text-[10.5px] text-muted-foreground', inline && 'px-0', className)}>
      <span id={id} className={inline ? 'sr-only' : undefined}>{label}</span>
      <button
        ref={button}
        type="button"
        aria-labelledby={id}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2 rounded-full px-3 text-left text-xs font-medium text-foreground outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring',
          inline ? 'h-8 bg-muted hover:bg-accent' : 'h-9 bg-card shadow-xs ring-1 ring-border/70 hover:bg-muted',
          open && 'bg-accent',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label ?? ''}</span>
        <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} strokeWidth={2} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && button.current && (
          <Options
            key="options"
            anchor={button.current}
            width={width}
            options={options}
            value={value}
            label={label}
            onPick={(next) => {
              onChange(String(next));
              close();
            }}
            onClose={close}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export default SelectPill;
