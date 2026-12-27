// The controller on the screen: for a player who has none, and to see what a real one says (what is pressed lights up). It is a source like
// the real ones (padSource.drive), so what works here works with those.
//
// A mouse has one pointer: a right click holds a button, or a stick where it is, until the next click. A click on a stick is L3 / R3.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { GripHorizontal, X } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { IconButton } from '../ui/IconButton.jsx';
import { PAD_BUTTONS, REST, isPressed, padCap } from './padModel.js';
import { drive, padState, setVirtual, subscribePad, usePadStore } from './padSource.js';

const W = 336;
const H = 176;
const REACH = 24;               // how far a stick's knob goes, px
const FACE = 25;                // from the middle of A B X Y to each

/** Centre and size of every button; the sticks are apart. */
const PLACES = {
  PadLT: [46, 20, 60, 24], PadLB: [46, 48, 60, 24], PadRT: [W - 46, 20, 60, 24], PadRB: [W - 46, 48, 60, 24],
  PadUp: [124, 108, 24, 24], PadDown: [124, 156, 24, 24], PadLeft: [100, 132, 24, 24], PadRight: [148, 132, 24, 24],
  PadBack: [144, 64, 36, 24], PadStart: [W - 144, 64, 36, 24],
  PadY: [W - 48, 108 - FACE, 28, 28], PadA: [W - 48, 108 + FACE, 28, 28], PadX: [W - 48 - FACE, 108, 28, 28], PadB: [W - 48 + FACE, 108, 28, 28],
};
const STICK_PLACES = { left: [48, 112], right: [W - 122, 132] };
const at = ([x, y, w, h]) => ({ left: x - w / 2, top: y - h / 2, width: w, height: h });
const bit = (name) => 1 << PAD_BUTTONS.indexOf(name);

function Stick({ side, x, y, pressed, onMove, onPress }) {
  const press = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    const el = e.currentTarget;
    const view = el.ownerDocument.defaultView;
    const box = el.getBoundingClientRect();
    const scale = box.width / 64 || 1;
    let moved = false;
    const move = (ev) => {
      const dx = (ev.clientX - box.left - box.width / 2) / (REACH * scale);
      const dy = (ev.clientY - box.top - box.height / 2) / (REACH * scale);
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      const push = Math.max(1, Math.hypot(dx, dy));
      onMove(dx / push, dy / push);
    };
    const up = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      view.removeEventListener('pointercancel', up);
      if (moved ? e.button === 0 : x || y) onMove(0, 0);        // a right click leaves it where it is, the next click lets go
      else if (!moved && e.button === 0) onPress();
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
  };
  return (
    <button
      type="button"
      tabIndex={-1}
      data-stick={side}
      aria-label={t(side === 'left' ? 'pad.sol_cubuk' : 'pad.sag_cubuk')}
      style={at([...STICK_PLACES[side], 64, 64])}
      onPointerDown={press}
      className="absolute grid cursor-grab touch-none place-items-center rounded-full border border-foreground/15 bg-foreground/5 active:cursor-grabbing"
    >
      <span
        aria-hidden="true"
        className={cn('size-9 rounded-full shadow-sm transition-colors duration-100', pressed || x || y ? 'bg-primary' : 'bg-foreground/25')}
        style={{ transform: `translate(${x * REACH}px, ${y * REACH}px)` }}
      />
    </button>
  );
}

export function PadFace({ className }) {
  const state = useSyncExternalStore(subscribePad, padState, padState);
  const brand = usePadStore((s) => s.connected?.brand);
  const mine = useRef(REST);
  const send = (patch) => {
    mine.current = { ...mine.current, ...patch };
    drive(mine.current);
  };
  const set = (name, on) => {
    const b = on ? mine.current.b | bit(name) : mine.current.b & ~bit(name);
    send({ b, ...(name === 'PadLT' ? { lt: on ? 1 : 0 } : name === 'PadRT' ? { rt: on ? 1 : 0 } : null) });
  };
  useEffect(() => () => drive(REST), []);

  const press = (name) => (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    if (mine.current.b & bit(name)) {               // held by a right click: this one lets go
      set(name, false);
      return;
    }
    set(name, true);
    if (e.button === 2) return;
    const view = e.currentTarget.ownerDocument.defaultView;
    const up = () => {
      view.removeEventListener('pointerup', up);
      view.removeEventListener('pointercancel', up);
      set(name, false);
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
  };
  const click = (name) => {
    set(name, true);
    setTimeout(() => set(name, false), 90);
  };

  return (
    <div className={cn('relative shrink-0', className)} style={{ width: W, height: H }} onContextMenu={(e) => e.preventDefault()}>
      {Object.entries(PLACES).map(([name, place]) => (
        <button
          key={name}
          type="button"
          tabIndex={-1}
          data-pad={name}
          data-lit={isPressed(state, name) || undefined}
          aria-label={padCap(name, brand)}
          style={at(place)}
          onPointerDown={press(name)}
          className={cn(
            'absolute grid cursor-pointer touch-none place-items-center rounded-full text-[11px] font-bold leading-none transition-[background-color,color,transform] duration-100 active:scale-90',
            isPressed(state, name) ? 'bg-primary text-primary-foreground' : 'bg-foreground/10 text-foreground hover:bg-foreground/20',
          )}
        >
          {padCap(name, brand)}
        </button>
      ))}
      <Stick side="left" x={state.x} y={state.y} pressed={isPressed(state, 'PadLS')} onMove={(x, y) => send({ x, y })} onPress={() => click('PadLS')} />
      <Stick side="right" x={state.rx} y={state.ry} pressed={isPressed(state, 'PadRS')} onMove={(rx, ry) => send({ rx, ry })} onPress={() => click('PadRS')} />
    </div>
  );
}

/** Over the window's picture, moved by its grip. Nothing unless the drawn controller is on. */
export default function VirtualPad({ className }) {
  const shown = usePadStore((s) => s.virtual);
  const ref = useRef(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [scale, setScale] = useState(1);

  // As large as the window lets it be.
  useEffect(() => {
    const room = ref.current?.offsetParent?.offsetParent;       // the window, not the strip this is centred in
    const Observer = room?.ownerDocument.defaultView?.ResizeObserver;
    if (!Observer) return undefined;
    const observer = new Observer(() => setScale(Math.max(0.5, Math.min(1, (room.clientWidth - 16) / (W + 24), (room.clientHeight * 0.6) / (H + 40)))));
    observer.observe(room);
    return () => observer.disconnect();
  }, [shown]);

  if (!shown) return null;
  const drag = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    const view = e.currentTarget.ownerDocument.defaultView;
    const start = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    const box = ref.current.getBoundingClientRect();
    const room = (ref.current.offsetParent.offsetParent || ref.current.offsetParent).getBoundingClientRect();
    const keep = (value, low, high) => Math.min(Math.max(value, Math.min(low, high)), Math.max(low, high));
    const move = (ev) => setOffset({
      x: keep(ev.clientX - start.x, offset.x + room.left - box.left, offset.x + room.right - box.right),
      y: keep(ev.clientY - start.y, offset.y + room.top - box.top, offset.y + room.bottom - box.bottom),
    });
    const up = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
  };
  return (
    <div className={cn('pointer-events-none absolute inset-x-0 bottom-3 z-40 flex justify-center', className)}>
      <section
        ref={ref}
        aria-label={t('pad.sanal_kol')}
        data-testid="virtual-pad"
        data-workbench-chrome=""
        style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: 'bottom center' }}
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto rounded-[28px] border border-border/70 p-3 pt-1 text-popover-foreground shadow-window bg-popover/95 liquid-edge select-none"
      >
        <header onPointerDown={drag} className="mb-1 flex h-8 cursor-grab touch-none items-center gap-2 pl-1 active:cursor-grabbing">
          <GripHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="text-[12px] font-semibold">{t('pad.sanal_kol')}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{t('pad.sag_tik_tutar')}</span>
          <IconButton label={t('pad.sanal_kolu_kapat')} onClick={() => setVirtual(false)}><X /></IconButton>
        </header>
        <PadFace />
      </section>
    </div>
  );
}
