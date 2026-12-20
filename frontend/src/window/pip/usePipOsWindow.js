// PiP penceresinin (Tauri WebviewWindow, çerçevesiz) işletim sistemi tarafı: sürükleme, kenardan boyutlandırma, büyüt / tam ekran ve
// durumu (büyütülmüş mü, tam ekran mı). Çerçeve bizim olduğu için bunların hepsini kendi başlığımız ve tutamaçlarımız tetikler.
//
// Windows gibi davranış: başlığa basılı tutup sürüklemek (kenara yapıştırma dahil, büyütülmüşse önce eski boyuta döner) ve çift tık
// işletim sistemine bırakılır; biz yalnızca "sürükleme başladı" / "çift tık" der, geri kalanını Windows yapar.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauriHost } from './pipBridge.js';
import { invokeShell } from '../../lib/tauriShell.js';
import { osSnapBoxFor } from '../windowModel.js';
import { logger } from '../../lib/logger.js';

let currentWindow = null;
function osWindow() {
  if (!isTauriHost()) return Promise.resolve(null);
  currentWindow ||= import('@tauri-apps/api/webviewWindow').then((m) => m.getCurrentWebviewWindow());
  return currentWindow;
}

const swallow = logger.swallow('oswindow', 'PiP pencere işlemi');

export const PIP_RESIZE_DIRECTIONS = Object.freeze([
  'North', 'South', 'East', 'West', 'NorthEast', 'NorthWest', 'SouthEast', 'SouthWest',
]);

const MOVE_MS = 170;
const easeOut = (p) => 1 - (1 - p) ** 3;

/**
 * The VISIBLE box of the OS window in CSS (logical) px. Its inner position, not its outer one: Windows keeps an invisible border around a
 * frameless window that has a shadow (~7 px left, right and bottom), and the outer corner is the border's.
 */
async function boxOf(w) {
  const [position, size, scale] = await Promise.all([w.innerPosition(), w.innerSize(), w.scaleFactor()]);
  return { x: position.x / scale, y: position.y / scale, w: size.width / scale, h: size.height / scale };
}

// Only the newest move runs: two loops moving the same window (a layout picked twice quickly, a header growing while a layout is applied)
// pulled it back and forth — the end was right, the way there stuttered.
let moveToken = 0;

/** Moves / resizes the OS window to `to` over a short ease-out (the OS itself has no animation for a programmatic change). */
async function animateBox(w, from, to, ms = MOVE_MS) {
  const token = ++moveToken;
  const { LogicalPosition, LogicalSize } = await import('@tauri-apps/api/dpi');
  // `to` is where the visible box must land; setPosition places the outer corner.
  const [outer, inner, scale] = await Promise.all([w.outerPosition(), w.innerPosition(), w.scaleFactor()]);
  const border = { x: (inner.x - outer.x) / scale, y: (inner.y - outer.y) / scale };
  const apply = (b) => Promise.all([
    w.setPosition(new LogicalPosition(Math.round(b.x) - border.x, Math.round(b.y) - border.y)),
    w.setSize(new LogicalSize(Math.round(b.w), Math.round(b.h))),
  ]);
  const started = performance.now();
  for (;;) {
    if (token !== moveToken) return;   // a newer move took over from wherever the window is now
    const p = Math.min(1, (performance.now() - started) / ms);
    const k = easeOut(p);
    // eslint-disable-next-line no-await-in-loop
    await apply({
      x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k,
      w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k,
    });
    if (p >= 1) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

/** "Cover the screen" / "previous size". From full screen it always ends up maximized: toggleMaximize alone leaves the window in full screen. */
export async function toggleMaximizeOf(w) {
  if (!(await w.isFullscreen())) return w.toggleMaximize();
  return maximizeOf(w);
}

async function maximizeOf(w) {
  if (await w.isFullscreen()) {
    // Maximized first, then out of full screen: it lands on the maximized window, not on the small one it had before (a flash of it).
    if (!(await w.isMaximized())) await w.maximize();
    await w.setFullscreen(false);
  }
  if (!(await w.isMaximized())) await w.maximize();   // whatever the first step did not settle
}

/** The work area of the screen the window is on (CSS px; the taskbar is outside it). */
export const workArea = () => ({
  x: window.screen?.availLeft || 0,
  y: window.screen?.availTop || 0,
  w: window.screen?.availWidth || window.innerWidth,
  h: window.screen?.availHeight || window.innerHeight,
});

const NO_EDGES = Object.freeze({ left: false, top: false, right: false, bottom: false });
const EDGE_SETTLE_MS = 120;   // a drag reports every pixel: the edges are read when it pauses

/** Which sides of `box` lie on the work area's edge (or past it). */
function touchedEdges(box, area) {
  const slack = 1.5;
  return {
    left: box.x <= area.x + slack,
    top: box.y <= area.y + slack,
    right: box.x + box.w >= area.x + area.w - slack,
    bottom: box.y + box.h >= area.y + area.h - slack,
  };
}

export function usePipOsWindow() {
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [edges, setEdges] = useState(NO_EDGES);
  const pushRef = useRef(0);   // how far the window was pushed down when the header grew against the top of the screen

  useEffect(() => {
    let dead = false;
    let timer = null;
    const offs = [];
    (async () => {
      const w = await osWindow();
      if (!w) return;
      const readEdges = async () => {
        const next = touchedEdges(await boxOf(w), workArea());
        if (!dead) setEdges((prev) => (Object.keys(next).every((k) => next[k] === prev[k]) ? prev : next));
      };
      const sync = async () => {
        const [isMax, isFull] = await Promise.all([w.isMaximized(), w.isFullscreen()]);
        if (!dead) {
          setMaximized(isMax);
          setFullscreen(isFull);
        }
      };
      const moved = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { readEdges().catch(swallow); }, EDGE_SETTLE_MS);
      };
      const keep = (off) => {
        if (dead) off();
        else offs.push(off);
      };
      await sync();
      keep(await w.onResized(() => { sync().catch(swallow); moved(); }));
      readEdges().catch(swallow);
      keep(await w.onMoved(moved));
    })().catch(swallow);
    return () => {
      dead = true;
      clearTimeout(timer);
      offs.forEach((off) => off());
    };
  }, []);

  // The OS's own frame (rounded corners, a 1 px border) is square and bare while the window touches an edge of the screen's work area —
  // snapped to a half / corner, maximized, full screen — so no edge of the window is seen there; the page draws its line on the other
  // sides (pipBorder.js). The shell does it (src-tauri pip_edges.rs); off the shell nothing happens.
  const flush = maximized || fullscreen || Object.values(edges).some(Boolean);
  useEffect(() => {
    invokeShell('pip_frame_flush', { flush });
  }, [flush]);

  const run = useCallback((fn) => osWindow().then((w) => (w ? fn(w) : undefined)).catch(swallow), []);

  const actions = useMemo(
    () => ({
      startDragging: () => run((w) => w.startDragging()),
      startResize: (direction) => run((w) => w.startResizeDragging(direction)),
      toggleMaximize: () => run(toggleMaximizeOf),
      minimize: () => run((w) => w.minimize()),
      toggleFullscreen: () => run(async (w) => w.setFullscreen(!(await w.isFullscreen()))),
      setAlwaysOnTop: (on) => run((w) => w.setAlwaysOnTop(Boolean(on))),
      /**
       * The header appeared (`delta` > 0) or went away (< 0): the PICTURE keeps its size and place. The window grows upward by the header's
       * height; pressed against the top of the screen it is pushed down by the shortfall instead (and gives that back when the header
       * goes). Smooth. Nothing to do for a maximized / full-screen window (its box is the screen).
       */
      growForHeader: (delta) => run(async (w) => {
        if (!delta || await w.isMaximized() || await w.isFullscreen()) return;
        const from = await boxOf(w);
        const top = workArea().y;
        let to;
        if (delta > 0) {
          const wanted = from.y - delta;
          const y = Math.max(top, wanted);
          pushRef.current = y - wanted;
          to = { x: from.x, y, w: from.w, h: from.h + delta };
        } else {
          to = { x: from.x, y: Math.max(top, from.y - delta - pushRef.current), w: from.w, h: Math.max(1, from.h + delta) };
          pushRef.current = 0;
        }
        await animateBox(w, from, to);
      }),
      /** Moves / resizes the window to `to` (CSS px of the screen) over `ms` — the settle of an edge resize (usePipResizeGhost). */
      setBox: (to, ms = MOVE_MS) => run(async (w) => {
        pushRef.current = 0;
        await animateBox(w, await boxOf(w), to, ms);
      }),
      /** Puts the window on a zone of the screen's work area (windowModel.OS_SNAP_ZONES: halves, quarters, thirds, 3/5 + stack…); 'max' fills it. */
      snap: (zone) => run(async (w) => {
        if (zone === 'max') {
          await maximizeOf(w);
          return;
        }
        const area = workArea();
        const rel = osSnapBoxFor(zone, { w: area.w, h: area.h });
        if (!rel) return;
        // From full screen / maximized the window shrinks from the screen it filled, not from the old small box the OS puts it back to
        // for a moment (that showed as a jump to the old size, then a slide).
        const big = (await w.isFullscreen()) || (await w.isMaximized());
        const was = big ? { x: area.x, y: area.y, w: area.w, h: area.h } : null;
        if (await w.isFullscreen()) await w.setFullscreen(false);
        if (await w.isMaximized()) await w.unmaximize();
        pushRef.current = 0;
        await animateBox(w, was || (await boxOf(w)), { x: area.x + rel.x, y: area.y + rel.y, w: rel.w, h: rel.h });
      }),
    }),
    [run],
  );

  return { maximized, fullscreen, edges, ...actions };
}
