// One gesture for every panel: what was pressed GROWS into its page while the page under it steps back, both on the same
// spring; the way back is the same path the other way round. No frame is ever empty: the page below is never taken away.
//
//   <MorphStage view={view} base={<Main />}>{(view) => <Page />}</MorphStage>
//
//   data-morph="wifi"   on what is pressed (in the page below): the window the page "wifi" opens from.
//   data-fly="title"    on the same thing at both ends (the name, the figure, the cover): it flies from one place to the other.
//                       Letters grow by their font size, a "cover" or a "ring" by its box.
//   data-morph-fade     on the rest of the page: it appears as the window makes room for it.
//
// ONE number (how far open, 0..1) drives everything, so nothing can run ahead or wait, and a press half way turns round from
// where it is, with its speed. Only clip-path, transform and opacity are written, straight to the elements: React renders the
// page once, before the first moving frame. Never put a transform or a filter on what carries data-fly or data-morph-fade.
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { animate, useMotionValue, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils.js';

const OPEN = { type: 'spring', stiffness: 360, damping: 36, mass: 0.9, restDelta: 0.002, restSpeed: 0.02 };
const CLOSE = { type: 'spring', stiffness: 460, damping: 41, mass: 0.9, restDelta: 0.002, restSpeed: 0.02 };
/** The pressed part and the page's window are the same shape at the start: one melts into the other this early. */
const MELT = 0.14;
const RECEDE = 0.04;

const clamp = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, p) => a + (b - a) * p;

/** The pages on the stage after `view` was asked for; the same array when nothing changes. `closing` ones are on their way out. */
export function nextLayers(layers, view) {
  const open = layers.filter((layer) => !layer.closing);
  const top = open[open.length - 1];
  if ((top?.key ?? null) === (view ?? null)) return layers;
  const leave = (keep) => [...open.slice(0, keep), { ...top, closing: true, still: false }];
  if (!view) return leave(0);
  const at = open.findIndex((layer) => layer.key === view);
  if (at >= 0) return leave(at + 1);
  // Pressed again while it was closing: it turns round.
  if (layers.some((layer) => layer.key === view)) return layers.map((layer) => (layer.key === view ? { ...layer, closing: false } : layer));
  return [...layers, { key: view, closing: false, still: false }];
}

export function MorphStage({ view = null, base, children, className, radius = 16, surface = 'bg-popover' }) {
  // A page the stage begins with is simply there.
  const [layers, setLayers] = useState(() => (view ? [{ key: view, closing: false, still: true }] : []));
  const shown = nextLayers(layers, view);
  if (shown !== layers) setLayers(shown);
  const onGone = useCallback((key) => setLayers((now) => now.filter((layer) => layer.key !== key || !layer.closing)), []);
  return (
    <div className={cn('relative overflow-hidden', className)}>
      {/* `isolate`: nothing of a page below (a chosen tile stands above its neighbours) can come up over the page that covers it. */}
      <div className="absolute inset-0 isolate"><div className="h-full">{base}</div></div>
      {shown.map((layer) => (
        <MorphPage key={layer.key} name={layer.key} closing={layer.closing} still={layer.still} onGone={onGone} radius={radius} surface={surface}>
          {children(layer.key)}
        </MorphPage>
      ))}
    </div>
  );
}

const ALL_STYLES = ['clipPath', 'opacity', 'transform', 'transformOrigin', 'borderRadius', 'willChange', 'visibility', 'color'];
const clear = (el) => ALL_STYLES.forEach((name) => { el.style[name] = ''; });

/** Everything the way needs, read once: where the pressed part is, and where what flies starts and ends. */
function readScene(sheet, under, name, radius) {
  const flying = [...sheet.querySelectorAll('[data-fly]')];
  const fades = [...sheet.querySelectorAll('[data-morph-fade]')];
  [under, sheet.children[1].firstElementChild, ...flying].forEach((el) => { el.style.transform = 'none'; });
  const stage = sheet.getBoundingClientRect();
  const zoom = stage.width / sheet.offsetWidth || 1;          // the panel itself may still be growing in
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - stage.left) / zoom, y: (r.top - stage.top) / zoom, w: r.width / zoom, h: r.height / zoom };
  };
  const width = sheet.offsetWidth;
  const height = sheet.offsetHeight;
  const pressed = under.querySelector(`[data-morph="${name}"]`);
  let from = pressed ? box(pressed) : null;
  // Scrolled out of sight or not laid out: the page comes in on its own.
  if (from && (!from.w || from.y + from.h <= 0 || from.y >= height || from.x + from.w <= 0 || from.x >= width)) from = null;
  if (from) from.r = Math.min(parseFloat(getComputedStyle(pressed).borderTopLeftRadius) || 0, from.w / 2, from.h / 2);
  const flights = from ? flying.map((el) => {
    const source = pressed.querySelector(`[data-fly="${el.dataset.fly}"]`);
    if (!source) return null;
    const a = box(source);
    const b = box(el);
    if (!a.w || !b.w) return null;
    const cover = el.dataset.fly === 'cover' || el.dataset.fly === 'ring';
    // Letters keep their shape: they grow by their font size, a picture by its box.
    const scale = cover ? Math.max(a.w / b.w, a.h / b.h) : parseFloat(getComputedStyle(source).fontSize) / parseFloat(getComputedStyle(el).fontSize) || 1;
    return {
      el, scale,
      dx: a.x - b.x + (cover ? (a.w - b.w * scale) / 2 : 0),
      dy: a.y + a.h / 2 - b.y - b.h / 2,
      round: cover ? [a.h / 2 / scale, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0] : null,
    };
  }).filter(Boolean) : [];
  // What has nowhere to fly from appears with the rest.
  const flown = new Set(flights.map((flight) => flight.el));
  fades.push(...flying.filter((el) => !flown.has(el)));
  return { from, flights, flying, fades, width, height, radius, pressed };
}

function paint(sheet, under, edge, scene, value) {
  const p = clamp(value);
  // While the two melt into one another what flies stands still over its twin: no double letters.
  const flown = clamp((p - MELT) / (1 - MELT));
  // Letters are in their place early, before what they would cross appears.
  const early = clamp((p - MELT) / 0.5);
  const landed = 1 - (1 - early) ** 2;
  const page = sheet.children[1].firstElementChild;
  const { from, flights, fades, width, height, radius } = scene;
  const veil = clamp((p - 0.4) / 0.45);
  if (from) {
    const x = mix(from.x, 0, p);
    const y = mix(from.y, 0, p);
    const w = mix(from.w, width, p);
    const h = mix(from.h, height, p);
    const r = mix(from.r, radius, p);
    sheet.style.clipPath = `inset(${y}px ${width - x - w}px ${height - y - h}px ${x}px round ${r}px)`;
    sheet.style.opacity = clamp(p / MELT);
    // The window's own hairline, so it reads as one thing that grows and not as a hole.
    edge.setAttribute('x', x + 0.5);
    edge.setAttribute('y', y + 0.5);
    edge.setAttribute('width', Math.max(0, w - 1));
    edge.setAttribute('height', Math.max(0, h - 1));
    edge.setAttribute('rx', Math.max(0, r - 0.5));
    edge.parentNode.style.opacity = 1 - clamp((p - 0.8) / 0.2);
    // The page hangs from its window's top left corner: its own title is what is seen first, whichever way the window grows.
    page.style.transform = `translate(${x}px, ${y}px)`;
    under.style.transformOrigin = `${from.x + from.w / 2}px ${from.y + from.h / 2}px`;
  } else {
    sheet.style.opacity = p;
    sheet.style.transform = `translateX(${(1 - p) * 28}px)`;
    edge.parentNode.style.opacity = 0;
  }
  fades.forEach((el) => { el.style.opacity = veil; });
  flights.forEach(({ el, scale, dx, dy, round }) => {
    // Measured inside the moving window, so it never leaves it; still (over its twin) until the two have melted.
    const way = round ? flown : landed;
    el.style.transformOrigin = round ? '0 50%' : 'left center';
    el.style.transform = `translate(${(dx - from.x * (1 - p)) * (1 - way)}px, ${(dy - from.y * (1 - p)) * (1 - way)}px) scale(${mix(scale, 1, way)})`;
    // On a page's ink block the letters turn as the ink arrives under them.
    if (el.dataset.flyInk !== undefined) el.style.color = p < 1 ? `color-mix(in oklab, var(--primary-foreground) ${veil * 100}%, var(--foreground))` : '';
    if (round) el.style.borderRadius = `${mix(round[0], round[1], flown)}px`;
  });
  under.style.transform = `scale(${1 - RECEDE * p})`;
  // The panel is glass: the page covers with its solid ground while there is something under it to cover, then the ground goes and
  // the glass is seen again.
  under.style.opacity = 1 - clamp(p / 0.7);
  sheet.firstElementChild.style.opacity = from ? 1 - clamp((p - 0.65) / 0.35) : 0;
}

function MorphPage({ name, closing, still, onGone, radius, surface, children }) {
  const sheet = useRef(null);
  const edge = useRef(null);
  const progress = useMotionValue(still ? 1 : 0);
  const reduce = useReducedMotion();

  useLayoutEffect(() => {
    const el = sheet.current;
    const under = el.previousElementSibling.querySelector(':scope > [data-morph-body]') ?? el.previousElementSibling.firstElementChild;
    const goal = closing ? 0 : 1;
    let scene = null;
    const settle = () => {
      scene?.fades.forEach(clear);
      scene?.flying.forEach(clear);
      edge.current.parentNode.style.opacity = 0;
      if (closing) {
        onGone(name);
        return;
      }
      clear(el);
      clear(el.children[1].firstElementChild);
      el.firstElementChild.style.opacity = 0;
      clear(under);
      // Transparent too: framer-motion writes `visibility: visible` on what it animates between places, and that shows through a
      // hidden parent.
      under.style.visibility = 'hidden';
      under.style.opacity = 0;
    };
    if (closing) under.removeAttribute('inert');
    else under.setAttribute('inert', '');
    // No layout (a test, a hidden window) or no motion wanted: there at once.
    if (still || reduce || !el.offsetWidth || document.hidden) {
      progress.jump(goal);
      settle();
      return () => {};
    }
    under.style.visibility = '';
    const focused = document.activeElement;
    scene = readScene(el, under, name, radius);
    if (!closing && under.contains(focused)) el.focus({ preventScroll: true });
    if (closing && el.contains(focused)) scene.pressed?.focus?.({ preventScroll: true });
    [under, el.children[1].firstElementChild, ...scene.flights.map((flight) => flight.el), ...scene.fades].forEach((node) => { node.style.willChange = 'transform, opacity'; });
    el.style.willChange = 'clip-path, opacity';
    const draw = (value) => paint(el, under, edge.current, scene, value);
    draw(progress.get());
    const stopDrawing = progress.on('change', draw);
    let run = null;
    // The page was just built: the clock starts with the first frame that can show it, or the build's length would be
    // swallowed as a jump.
    const frame = requestAnimationFrame(() => {
      run = animate(progress, goal, { ...(closing ? CLOSE : OPEN), onComplete: settle });
    });
    return () => {
      cancelAnimationFrame(frame);
      run?.stop();
      stopDrawing();
    };
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Taken off the stage in whatever state: the page below is whole again.
  useLayoutEffect(() => {
    const below = sheet.current.previousElementSibling;
    const under = below.querySelector(':scope > [data-morph-body]') ?? below.firstElementChild;
    const above = sheet.current;
    return () => {
      if (above.nextElementSibling?.dataset?.morphPage) return;      // another page covers it now
      clear(under);
      under.removeAttribute('inert');
    };
  }, []);

  return (
    <div ref={sheet} data-morph-page={name} tabIndex={-1} className={cn('absolute inset-0 isolate outline-none', closing && 'pointer-events-none')}>
      <div aria-hidden="true" className={cn('absolute inset-0 opacity-0', surface)} />
      {/* The page a page of its own is opened from steps back in the same way: its inner box. */}
      <div data-morph-body className="relative h-full"><div className="h-full">{children}</div></div>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full opacity-0"><rect ref={edge} fill="none" stroke="var(--border)" /></svg>
    </div>
  );
}

export default MorphStage;
