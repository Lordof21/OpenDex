import { useEffect } from 'react';
import { modeOf, targetDisplaySizeForWindow, useWindowStore } from '../windowStore.js';
import { getSettings } from '../../settings/settingsApi.js';
import { logger } from '../../lib/logger.js';

/** Asks the phone for the resolution that fits the frame's box, after the box has been still for a moment. */
export function useWindowAutoResize({ win, settings, liveSettings, frameRef, pipWindow, isResizing, isDragging, returnedRef }) {
  // Viewport / container resize observer & initial layout reconciliation
  useEffect(() => {
    if (pipWindow) return;

    let resizeTimeout = null;
    let lastReportedW = 0;
    let lastReportedH = 0;

    const handleResize = async () => {
      if (!frameRef.current) return;
      if (isResizing || isDragging) return;
      const rect = frameRef.current.getBoundingClientRect();
      const currentW = Math.round(rect.width);
      const currentH = Math.round(rect.height);

      if (currentW < 100 || currentH < 100) return;
      if (currentW === lastReportedW && currentH === lastReportedH) return;
      lastReportedW = currentW;
      lastReportedH = currentH;
      if (returnedRef.current) return;

      const store = useWindowStore.getState();
      const currentWin = store.windows.find((w) => w.id === win.id);
      if (!currentWin || currentWin.resolutionLocked) return;
      // Bir kip/boyut geçişi sürerken çerçeve ARA bir kutudadır (yay animasyonu): o kutu için çözünürlük istemek, geçişin
      // kendi (doğru) isteğiyle çakışırdı. Geçiş bitince yeniden bakılır.
      if (currentWin.pendingResizeTransition) {
        lastReportedW = 0;
        lastReportedH = 0;
        debouncedResize();
        return;
      }

      let s = liveSettings || settings;
      if (!s) {
        try { s = await getSettings(); } catch {}
      }
      if (!s?.dynamic_resolution_enabled) return;

      // Kutu → tuval payı ve DPI politikası tek yerde (windowModel): başlık durumu ve pencerenin kendi politikası dahil.
      const winMode = modeOf(currentWin);
      const target = targetDisplaySizeForWindow(
        currentWin,
        { ...s, resolution_mode: s?.resolution_mode || 'dynamic_fix' },
        { w: currentW, h: currentH },
        { mode: winMode },
      );

      if (!target) return;
      if (target.w === currentWin.deviceW && target.h === currentWin.deviceH && (target.dpi == null || target.dpi === currentWin.dpi)) return;

      logger.trace(`[OpenDeX:WindowReconcile 📐] win=${win.id} mode=${winMode} box=${currentW}x${currentH} -> target=${target.w}x${target.h}@${target.dpi}DPI`);
      store.commitResize(win.id, target.w, target.h, target.dpi, { settings: s }).catch(() => {});
    };

    const debouncedResize = () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(handleResize, 250);
    };

    const initialTimer = setTimeout(() => {
      if (frameRef.current) {
        const rect = frameRef.current.getBoundingClientRect();
        lastReportedW = Math.round(rect.width);
        lastReportedH = Math.round(rect.height);
        handleResize();
      }
    }, 200);

    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && frameRef.current && (win.maximized || win.fullscreen)) {
      observer = new ResizeObserver(() => {
        debouncedResize();
      });
      observer.observe(frameRef.current);
    }
    window.addEventListener('resize', debouncedResize);

    return () => {
      clearTimeout(initialTimer);
      clearTimeout(resizeTimeout);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', debouncedResize);
    };
  }, [win.id, win.maximized, win.fullscreen, pipWindow, liveSettings, settings, isResizing, isDragging]);
}
