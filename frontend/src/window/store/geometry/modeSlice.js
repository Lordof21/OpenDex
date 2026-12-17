import { api } from '../../../lib/api.js';
import { clampDragY, saveAppGeometry } from '../../windowMath/index.js';
import { planArrowMove, planDragRestore, planFullscreenToggle, planMaximizeToggle, planSnap } from '../../windowModel.js';
import { isFrontendOnlyWindow } from '../../frontendOnly.js';
import { viewportCtx } from './common.js';

/** The window's box and mode: snap, maximize, fullscreen, pin, dragging and local geometry writes. */
export function createModeSlice(set, get, { patchWindow, nextSeq, runBoxTransition }) {
  return {
    snapSide: null,

    async applySnapZone(id, zone) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const plan = planSnap(win, zone, viewportCtx());
      if (!plan) return;
      return runBoxTransition(id, plan);
    },

    /** Win+Ok (Windows'un yerleştirme tuşları, bkz. windowModel.planArrowMove): sol/sağ yarı, köşe, kapla, geri al, küçült. */
    async moveWindowByArrow(id, arrow) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const next = planArrowMove(win, arrow, viewportCtx());
      if (next === 'minimize') return get().minimizeWindow(id);
      if (next) return runBoxTransition(id, next);
    },

    async toggleMaximize(id) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      return runBoxTransition(id, planMaximizeToggle(win, viewportCtx()));
    },

    /**
     * Kaplanmış / snap'li pencereyi başlıktan çekerken: eski (normal) boyuta HEMEN döner —
     * kullanıcı sürüklemenin ortasında olduğu için geçiş animasyonu/ilk-kare beklemesi yok. Çözünürlük arka
     * planda yeniden müzakere edilir. Yeni kutuyu (sürükleme başlangıcı için) döner; uygun değilse null.
     */
    dragRestoreWindow(id, pointer) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return null;
      const plan = planDragRestore(win, pointer, viewportCtx());
      if (!plan) return null;
      nextSeq(id); // sürüklemek, yolda olan kip geçişini geçersiz kılar
      if (win.pendingResizeTransition?.timeoutId) {
        clearTimeout(win.pendingResizeTransition.timeoutId);
      }
      patchWindow(id, { ...plan.patch, isSnapSettling: false, pendingResizeTransition: null });
      saveAppGeometry(win.package, { maximized: false, snapZone: null, x: plan.box.x, y: plan.box.y, w: plan.box.w, h: plan.box.h });
      if (!isFrontendOnlyWindow(win)) {
        api.post('/api/windows/mode', { window_id: id, mode: 'windowed' }).catch(() => {});
        get().applyDynamicResolutionToOpenWindows({ onlyId: id }).catch(() => {});
      }
      return plan.box;
    },

    /** Hub "Tam ekran" (mutlak, görev çubuğu dahil): diğer kiplerle AYNI geçiş yolu (runBoxTransition). */
    async toggleFullscreen(id) {
      const current = get().windows.find((w) => w.id === id);
      if (!current) return;
      return runBoxTransition(id, planFullscreenToggle(current, viewportCtx()));
    },

    togglePinWindow(id) {
      set((s) => {
        const windows = s.windows.map((w) => {
          if (w.id === id) {
            const pinned = !w.pinned;
            saveAppGeometry(w.package, { pinned });
            return { ...w, pinned };
          }
          return w;
        });
        return { windows };
      });
    },

    // ---------------------------------------------------------------- geometry

    dragWindow(id, x, y) {
      // Sideways and downward dragging stay unclamped: a panel may
      // still be pushed left/right/below the viewport like a real OS window.
      // The top edge is the one exception — clampDragY keeps the title bar
      // reachable, matching Windows: without it, a window dragged too far up
      // has nothing left on-screen to grab, permanently stranding it.
      const win = get().windows.find((w) => w.id === id);
      const clampedY = clampDragY(y);
      if (win) saveAppGeometry(win.package, { x, y: clampedY, snapZone: null });
      set((s) => ({
        windows: s.windows.map((w) => (w.id === id ? { ...w, x, y: clampedY, snapZone: null } : w)),
      }));
    },

    setLocalSize(id, w, h) {
      const win = get().windows.find((w) => w.id === id);
      if (win) saveAppGeometry(win.package, { w, h });
      set((s) => ({
        windows: s.windows.map((win) =>
          win.id === id ? { ...win, w, h } : win,
        ),
      }));
    },

    /** Generic geometry patch — used by edge/corner resize handles, which (for
     * left-edge drags) need to update x alongside w to keep the opposite edge
     * anchored in place. */
    setLocalGeometry(id, patch) {
      set((s) => ({
        windows: s.windows.map((win) => (win.id === id ? { ...win, ...patch } : win)),
      }));
    },

    setSnapSide(snapSide) {
      set({ snapSide });
    },

    async snapWindowToSide(id, side) {
      return get().applySnapZone(id, side);
    },

  };
}
