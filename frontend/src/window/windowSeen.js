// Is a window's picture on screen? The ONE answer for the video paint gate (media/videoDecoder.setVisible): an unseen window keeps
// decoding but draws a frame only now and then. Only sure cases count as unseen — a wrong "unseen" would show a 1 fps picture:
//   - the window is minimized;
//   - a window that fills the screen (maximized or fullscreen) is above it and its visible part lies inside that one;
//   - the page itself is hidden (the desktop window was hidden).
// Ordinary overlapping windows never count: one of them can be dragged at any moment, and the store learns its place only on release.
// A covered window whose taskbar preview is open counts as seen (watchWindow): the preview shows its live canvas.

import { useSyncExternalStore } from 'react';
import { useWindowStore } from './windowStore.js';
import { TASKBAR_H } from './windowMath/screen.js';
import { windowStackZ } from '../ui/zIndex.js';
import { isInPip } from './pip/pipRegistry.js';
import { isPipWebview } from '../lib/tauriShell.js';

const stackZ = (w) => windowStackZ({ z: w.zIndex || 0, fullscreen: w.fullscreen, pinned: w.pinned, focused: w.focused });

/** The part of the screen a window covers: everything when fullscreen, everything above the taskbar when maximized, else its box. */
function coverRect(w, vw, vh) {
  if (w.fullscreen) return { l: 0, t: 0, r: vw, b: vh };
  if (w.maximized) return { l: 0, t: 0, r: vw, b: Math.max(0, vh - TASKBAR_H) };
  const l = w.x ?? 0;
  const t = w.y ?? 0;
  return { l, t, r: l + (w.w || 0), b: t + (w.h || 0) };
}

/** True when a screen-filling window above `id` hides all of its on-screen part. `viewport` = { w, h } in CSS px. */
export function isWindowCovered(windows, id, viewport, { inPip = isInPip } = {}) {
  const list = windows || [];
  const win = list.find((w) => w.id === id);
  if (!win || !(viewport?.w > 0 && viewport?.h > 0)) return false;
  const box = coverRect(win, viewport.w, viewport.h);
  // Only what is on screen matters: a window pushed past an edge is clipped there.
  const shown = { l: Math.max(0, box.l), t: Math.max(0, box.t), r: Math.min(viewport.w, box.r), b: Math.min(viewport.h, box.b) };
  if (shown.r <= shown.l || shown.b <= shown.t) return false;
  const z = stackZ(win);
  return list.some((other) => {
    if (other.id === id || other.minimized || !(other.maximized || other.fullscreen) || inPip(other.id)) return false;
    if (stackZ(other) <= z) return false;
    const cover = coverRect(other, viewport.w, viewport.h);
    return shown.l >= cover.l && shown.t >= cover.t && shown.r <= cover.r && shown.b <= cover.b;
  });
}

const subscribePage = (onChange) => {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
};
const pageVisible = () => document.visibilityState !== 'hidden';

/** True while the page is shown. */
export function usePageVisible() {
  return useSyncExternalStore(subscribePage, pageVisible, () => true);
}

const viewportNow = () => ({ w: window.innerWidth, h: window.innerHeight });

// Windows someone is looking at another way: the taskbar preview card draws a covered window's live canvas, so it is drawn in full.
const watched = new Map();   // window id → how many watchers
const watchListeners = new Set();
const notifyWatch = () => watchListeners.forEach((fn) => fn());
const subscribeWatch = (fn) => {
  watchListeners.add(fn);
  return () => watchListeners.delete(fn);
};

/** Marks `id` as watched (its preview is open). Returns the release. */
export function watchWindow(id) {
  watched.set(id, (watched.get(id) || 0) + 1);
  notifyWatch();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (watched.get(id) || 1) - 1;
    if (left > 0) watched.set(id, left);
    else watched.delete(id);
    notifyWatch();
  };
}

/**
 * True while `win`'s picture can be seen. In a PiP webview the page is the window: only its own visibility counts (its store does
 * not stack the desktop's windows).
 */
export function useWindowSeen(win) {
  const pip = isPipWebview();
  const covered = useWindowStore((s) => !pip && isWindowCovered(s.windows, win.id, viewportNow()));
  const page = usePageVisible();
  const isWatched = useSyncExternalStore(subscribeWatch, () => watched.has(win.id), () => false);
  return page && (pip || !win.minimized) && (!covered || isWatched);
}
