// The dashed resize ghost of a PiP. A DeX window keeps its size while an edge is dragged and the ghost is drawn over the desktop; a
// PiP is an OS window, so its "desktop" is the screen: one transparent, frameless, click-through window covering the work area, owned
// by the PiP, in which the box is drawn exactly like DeX's (an element that follows the pointer — no OS window is resized per frame).
//
// It is NEVER shown or hidden: showing a window activates it (tao drops its "do not focus" mark right after creation), the PiP then
// loses focus in the middle of the drag, the pointer capture goes with it and the resize was committed at the first movement. It is
// made once, off the screen, and only MOVED (which activates nothing): onto the work area for a drag, back off afterwards.
//
// Its page is `/?pipghost=1` (PipGhostApp); what it draws comes as an event addressed to it.

import { isTauriHost } from './pipBridge.js';
import { workArea } from './usePipOsWindow.js';
import { logger } from '../../lib/logger.js';

export const PIP_GHOST_EVENT = 'opendex:pip-ghost';

/** Where the window waits between drags (no screen reaches this far). */
const PARKED = -32000;

const swallow = logger.swallow('oswindow', 'PiP boyut hayaleti');

/**
 * A handle on the ghost window of THIS PiP. The window is made on first use (`prepare` makes it ahead, when the cursor reaches an edge,
 * so the first drag does not wait for a webview to start).
 * `show` / `hide` are latest-wins: a burst of moves sends only the newest box.
 */
export function createPipGhost() {
  if (!isTauriHost()) return null;
  let windowPromise = null;
  let placed = false;   // the window is over the work area
  let area = null;      // the work area it covers
  let pending = null;
  let busy = false;

  const ensure = () => {
    windowPromise ||= (async () => {
      const { WebviewWindow, getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const owner = getCurrentWebviewWindow();
      const label = `${owner.label}-ghost`;
      const existing = await WebviewWindow.getByLabel(label);   // a reloaded PiP finds the one it made before
      if (existing) return existing;
      const size = workArea();
      const ghost = new WebviewWindow(label, {
        url: '/?pipghost=1',
        parent: owner.label,
        transparent: true,
        decorations: false,
        shadow: false,
        resizable: false,
        skipTaskbar: true,
        focus: false,
        focusable: false,
        alwaysOnTop: true,
        x: PARKED,
        y: PARKED,
        width: size.w,
        height: size.h,
      });
      await new Promise((resolve, reject) => {
        ghost.once('tauri://created', resolve);
        ghost.once('tauri://error', (event) => reject(event?.payload || event));
      });
      // A screen-sized window that took the clicks would block everything under it: without click-through there is no ghost.
      await ghost.setIgnoreCursorEvents(true).catch((error) => {
        ghost.destroy().catch(swallow);
        throw error;
      });
      return ghost;
    })().catch((error) => {
      logger.warn('oswindow', 'PiP boyut hayaleti açılamadı', error);
      windowPromise = null;
      return null;
    });
    return windowPromise;
  };

  const pump = async () => {
    if (busy) return;
    busy = true;
    try {
      while (pending) {
        const job = pending;
        pending = null;
        // eslint-disable-next-line no-await-in-loop
        const ghost = await ensure();
        // eslint-disable-next-line no-await-in-loop
        if (ghost) await job(ghost).catch(swallow);
      }
    } finally {
      busy = false;
    }
  };

  return {
    prepare() {
      ensure();
    },
    /** Draws `box` (CSS px of the screen) with `state` ({ text, waiting }). */
    show(box, state) {
      pending = async (ghost) => {
        const { emitTo } = await import('@tauri-apps/api/event');
        if (!placed) {
          const { LogicalPosition, LogicalSize } = await import('@tauri-apps/api/dpi');
          area = workArea();
          await ghost.setPosition(new LogicalPosition(area.x, area.y));
          await ghost.setSize(new LogicalSize(area.w, area.h));
          placed = true;
        }
        const drawn = { x: box.x - area.x, y: box.y - area.y, w: box.w, h: box.h };
        await emitTo(ghost.label, PIP_GHOST_EVENT, { ...state, box: drawn });
      };
      pump();
    },
    hide() {
      pending = async (ghost) => {
        if (!placed) return;
        placed = false;
        const [{ LogicalPosition }, { emitTo }] = await Promise.all([import('@tauri-apps/api/dpi'), import('@tauri-apps/api/event')]);
        await emitTo(ghost.label, PIP_GHOST_EVENT, { box: null });   // not flashed by the next drag
        await ghost.setPosition(new LogicalPosition(PARKED, PARKED));
      };
      pump();
    },
    destroy() {
      const made = windowPromise;
      windowPromise = null;
      pending = null;
      made?.then((ghost) => ghost?.destroy()).catch(swallow);
    },
  };
}
