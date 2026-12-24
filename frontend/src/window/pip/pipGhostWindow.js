// The dashed resize ghost of a PiP. Uses the shell's single native window (`src-tauri/src/pip_ghost.rs`; a layered Win32 one on Windows):
// zero WebView2 instances (< 2 MB instead of 60–110 MB per hovered PiP), zero focus stealing, and 0 ms open latency.

import { isTauriHost } from './pipBridge.js';
import { logger } from '../../lib/logger.js';

export const PIP_GHOST_EVENT = 'opendex:pip-ghost';

const swallow = logger.swallow('oswindow', 'PiP boyut hayaleti');

/**
 * The active theme's `--primary` as `[r, g, b]` for the native ghost, read once per drag. The theme's colours are oklch: the
 * browser converts them by painting one pixel — the text of the colour is never parsed.
 */
function readPrimaryRgb() {
  try {
    const probe = document.createElement('span');
    probe.style.color = 'var(--primary)';
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (color && ctx) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      if (a > 0) return [r, g, b];
    }
  } catch { /* fallback */ }
  return [59, 130, 246];
}

/**
 * A handle on the native Win32 resize ghost.
 * `prepare` is a zero-cost no-op (no WebView2 to pre-warm); `show` / `hide` are latest-wins.
 */
export function createPipGhost() {
  if (!isTauriHost()) return null;
  let visible = false;
  let pending = null;
  let busy = false;
  let accentRgb = null;

  const pump = async () => {
    if (busy) return;
    busy = true;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      while (pending) {
        const job = pending;
        pending = null;
        // eslint-disable-next-line no-await-in-loop
        await job(invoke).catch(swallow);
      }
    } catch (err) {
      swallow(err);
    } finally {
      busy = false;
    }
  };

  return {
    prepare() {
      // Native Win32 ghost opens instantaneously on first drag — nothing to spawn on hover.
    },
    /** Draws `box` (CSS px of the screen) with `state` ({ text, waiting }). */
    show(box, state) {
      if (!visible) accentRgb = readPrimaryRgb();
      visible = true;
      const dpr = window.devicePixelRatio || 1;
      pending = (invoke) =>
        invoke('pip_ghost_show', {
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          dpr,
          text: String(state?.text || ''),
          waiting: Boolean(state?.waiting),
          accentRgb,
        });
      pump();
    },
    hide() {
      if (!visible) return;
      visible = false;
      pending = (invoke) => invoke('pip_ghost_hide');
      pump();
    },
    destroy() {
      if (!visible) return;
      visible = false;
      pending = (invoke) => invoke('pip_ghost_hide');
      pump();
    },
  };
}
