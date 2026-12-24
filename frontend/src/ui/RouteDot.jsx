// Where an app's sound plays, as one round button: a click swaps DeX and the phone, a right click or a long press offers all
// three. The same route words and icons as everywhere else (audioRouting).
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { ROUTE_OPTIONS, routeOption } from './audioRouting.jsx';
import { FloatingPanel } from './FloatingPanel.jsx';
import { rovingKeys } from './rovingKeys.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

export const LONG_PRESS_MS = 450;

export function RouteDot({ value, onChange, label, className }) {
  const [anchor, setAnchor] = useState(null);
  const timer = useRef(null);
  const held = useRef(false);        // the press that opened the list must not also swap
  const option = routeOption(value);
  const Icon = option.icon;

  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);

  const pick = (next) => {
    setAnchor(null);
    if (next !== value) onChange(next);
  };

  return (
    <>
      <button
        type="button"
        aria-label={`${label}: ${option.label}`}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        title={t('flyout.ses_yuvarlak_ipucu')}
        onPointerDown={(event) => {
          held.current = false;
          if (event.button > 0) return;
          const button = event.currentTarget;
          stop();
          timer.current = setTimeout(() => { held.current = true; setAnchor(button); }, LONG_PRESS_MS);
        }}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(event) => { event.preventDefault(); stop(); setAnchor(event.currentTarget); }}
        onClick={() => {
          stop();
          if (held.current) { held.current = false; return; }
          if (anchor) setAnchor(null);
          else onChange(value === 'pc' ? 'phone' : 'pc');
        }}
        className={cn('relative grid size-11 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full bg-primary text-primary-foreground shadow-sm outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-95', className)}
      >
        {/* The icon of the new place rises in as the old one leaves. */}
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span key={option.value} className="grid place-items-center" initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ duration: 0.2 }}>
            <Icon className="size-[18px]" strokeWidth={1.9} />
          </motion.span>
        </AnimatePresence>
      </button>
      <AnimatePresence>
        {anchor && (
          <FloatingPanel key="routes" dropdown anchor={anchor} width={236} label={label} onClose={() => setAnchor(null)}>
            <div role="menu" aria-label={label} onKeyDown={(event) => rovingKeys(event, '[role="menuitemradio"]')}>
              {ROUTE_OPTIONS.map(({ value: route, label: name, icon: RouteIcon, detail }) => {
                const chosen = route === value;
                return (
                  <button
                    key={route}
                    type="button"
                    role="menuitemradio"
                    aria-checked={chosen}
                    onClick={() => pick(route)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
                  >
                    <span aria-hidden="true" className={cn('grid size-8 shrink-0 place-items-center rounded-full', chosen ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
                      <RouteIcon className="size-4" strokeWidth={1.9} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[12px] leading-4', chosen ? 'font-semibold' : 'font-medium')}>{name}</span>
                      <span className="block truncate text-[11px] leading-3 text-muted-foreground">{detail}</span>
                    </span>
                    <Check aria-hidden="true" className={cn('size-3.5 shrink-0', !chosen && 'invisible')} strokeWidth={2.6} />
                  </button>
                );
              })}
            </div>
          </FloatingPanel>
        )}
      </AnimatePresence>
    </>
  );
}

export default RouteDot;
