import { useEffect, useRef } from 'react';
import { markPipClosed, markPipOpen } from '../pip/pipRegistry.js';
import { adoptReturnedStream } from '../pip/adoptStream.js';
import { dpiPolicyOf, settingsForWindow, policyArgs, targetDisplaySizeForMode, useWindowStore } from '../windowStore.js';
import { getSettings } from '../../settings/settingsApi.js';
import { logger } from '../../lib/logger.js';

/** While the window is shown in a PiP: the registry knows it, the PiP's size drives the stream, and closing it brings the frame back. */
export function usePipLifecycle({ win, settings, pipWindow, setPipWindow, pipLeavingRef, returnedRef }) {
  // The store of this world does not know the window is shown in a PiP; what must not be done for it here asks the registry.
  useEffect(() => {
    if (!pipWindow) return undefined;
    markPipOpen(win.id);
    return () => markPipClosed(win.id);
  }, [pipWindow, win.id]);

  // The window left the desktop's list — closed from the taskbar or the tray, its phone gone, moved into the Workspace. This frame goes
  // with it, and so does the OS window it had: nobody else knows that one, it would stay with its last picture.
  const pipRef = useRef(null);
  pipRef.current = pipWindow;
  useEffect(() => () => {
    try {
      Promise.resolve(pipRef.current?.close?.()).catch(() => {});
    } catch { /* already closed */ }
  }, []);

  // PiP lifecycle
  useEffect(() => {
    if (!pipWindow) return;

    const triggerPipResize = async () => {
      if (!pipWindow.innerWidth || pipWindow.innerWidth < 100 || !pipWindow.innerHeight || pipWindow.innerHeight < 100) return;
      const store = useWindowStore.getState();
      const currentWin = store.windows.find((w) => w.id === win.id);
      if (!currentWin || currentWin.resolutionLocked) return;

      let s = settings;
      if (!s) {
        try { s = await getSettings(); } catch {}
      }
      const mode = settingsForWindow(currentWin, s)?.resolution_mode || 'dynamic_fix';
      const { customDpi, targetDp, phoneScale, autoDensity } = policyArgs(dpiPolicyOf(currentWin, s));
      const target = targetDisplaySizeForMode(
        mode,
        customDpi,
        targetDp,
        pipWindow.innerWidth,
        pipWindow.innerHeight,
        0, 0, false, false,
        phoneScale,
        autoDensity,
      );
      if (target) {
        logger.trace(`[OpenDeX:PiP 🪟] win=${win.id} size=${pipWindow.innerWidth}x${pipWindow.innerHeight} -> target=${target.w}x${target.h}@${target.dpi}DPI`);
        store.commitResize(win.id, target.w, target.h, target.dpi, { settings: s }).catch(() => {});
      }
    };

    let resizeTimeout = setTimeout(triggerPipResize, 300);
    const onResize = () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(triggerPipResize, 300);
    };

    let isClosing = false;
    const onHide = async () => {
      if (isClosing) return;
      isClosing = true;
      logger.trace(`[OpenDeX:PiP 🪟] PiP window closing for win=${win.id}`);
      const leaving = pipLeavingRef.current;
      returnedRef.current = !leaving;
      setPipWindow(null);
      if (leaving) {
        pipLeavingRef.current = false;
        return;
      }
      // Back on the desktop: the WINDOW adapts to the picture; nothing is asked of the phone (pip/adoptStream.js).
      await adoptReturnedStream(win.id, settings);
      setTimeout(() => { returnedRef.current = false; }, 500);
    };

    pipWindow.addEventListener?.('resize', onResize);
    pipWindow.addEventListener?.('beforeunload', onHide);

    let unlistenResize, unlistenClose;
    if (pipWindow.listen) {
      pipWindow.listen('tauri://resize', onResize).then(u => unlistenResize = u);
      pipWindow.listen('tauri://destroyed', onHide).then(u => unlistenClose = u);
    }

    return () => {
      clearTimeout(resizeTimeout);
      pipWindow.removeEventListener?.('resize', onResize);
      pipWindow.removeEventListener?.('beforeunload', onHide);
      if (unlistenResize) unlistenResize();
      if (unlistenClose) unlistenClose();
    };
  }, [pipWindow, win.id]);
}
