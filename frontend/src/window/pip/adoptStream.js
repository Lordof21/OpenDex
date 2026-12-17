// A window coming back from its own OS window (PiP) to the desktop: the DESKTOP FRAME adapts to the picture. Nothing is asked of
// the phone — no resize, no density change; whatever size the stream was left at is simply shown, pixel for pixel.

import { api } from '../../lib/api.js';
import { getSettings } from '../../settings/settingsApi.js';
import { useWindowStore } from '../windowStore.js';
import { chromeForMode, isHeaderHidden, settingsForWindow } from '../windowModel.js';
import { appViewportBox, devicePixelRatioSafe, isFixedMode, mirrorCanvasSize, pixelExactBox } from '../windowMath/index.js';

/**
 * The geometry patch that shows a `stream`-sized picture 1:1 in `win`'s desktop frame, or null when the frame stays as it is: it
 * already shows it, the window is full screen or its resolution is fixed / locked (the user's box is the user's), or it would not fit.
 */
export function boxForStream(win, stream, settings, { dpr, viewport }) {
  if (win.fullscreen || win.resolutionLocked || isFixedMode(settingsForWindow(win, settings)?.resolution_mode)) return null;
  if (pixelExactBox({ left: 0, top: 0, width: win.canvasW, height: win.canvasH }, dpr, stream.w, stream.h)) return null;   // already 1:1
  const canvas = mirrorCanvasSize(null, stream, dpr);   // the PiP was resized: the frame takes the stream's size
  if (!canvas) return null;
  const { dw, dh } = chromeForMode('normal', isHeaderHidden({ ...win, maximized: false }, settings));
  const w = Math.ceil(canvas.w) + dw;
  const h = Math.ceil(canvas.h) + dh;
  if (w > viewport.w || h > viewport.h) return null;
  const inside = (at, size, room) => Math.max(0, Math.min(at || 0, room - size));
  return { w, h, x: inside(win.x, w, viewport.w), y: inside(win.y, h, viewport.h), maximized: false, snapZone: null };
}

/** Reads what the phone streams now (this page did not see what the PiP did) and fits the window's frame to it. */
export async function adoptReturnedStream(id, knownSettings) {
  const [live, settings] = await Promise.all([
    api.get('/api/windows').catch(() => null),
    knownSettings || getSettings().catch(() => null),
  ]);
  const shown = Array.isArray(live) ? live.find((w) => w.window_id === id) : null;
  const win = useWindowStore.getState().windows.find((w) => w.id === id);
  if (!win || !(shown?.width > 0 && shown?.height > 0)) return;
  const patch = boxForStream(win, { w: shown.width, h: shown.height }, settings, {
    dpr: devicePixelRatioSafe(settings?.pixel_perfect_dpr ?? true),
    viewport: appViewportBox(),
  });
  useWindowStore.setState((s) => ({
    windows: s.windows.map((w) => (w.id === id ? { ...w, deviceW: shown.width, deviceH: shown.height, ...patch } : w)),
  }));
}
