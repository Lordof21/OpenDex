import { useSystemStore } from '../../../state/systemStore.js';
import { FRAME_BORDER_PX, FRAME_CHROME_H_PX, resizeMorph } from '../../windowMath/index.js';
import { logger } from '../../../lib/logger.js';
import { t } from '../../../i18n/index.js';

/** A resize waiting for the first frame of its new size: held, settled by that frame, or timed out. */
export function createPendingResizeSlice(set, get) {
  return {
    setPendingResizeTransition(id, from, to, options = {}) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;

      // Clear any existing timeout for this window
      if (win.pendingResizeTransition?.timeoutId) {
        clearTimeout(win.pendingResizeTransition.timeoutId);
      }

      const timeoutId = setTimeout(() => {
        const cur = get().windows.find((w) => w.id === id);
        const pending = cur?.pendingResizeTransition;
        if (pending?.isAwaitingFirstFrame && pending.timeoutId === timeoutId) {
          logger.warn('resize', `yeniden boyutlandırma zaman aşımı (5 sn) win=${id} (${cur.package})`);
          useSystemStore.getState().pushToast?.(t('window.yeniden_boyutlandirma_zaman_asimina'));
          // An instant transition already showed the window in its new box: it stays there (the stream keeps fitting
          // into it) instead of jumping back to where the drag started.
          const keep = pending.instant ? { w: pending.to.w, h: pending.to.h, x: pending.to.x, y: pending.to.y } : {};
          set((s) => ({
            windows: s.windows.map((w) =>
              w.id === id
                ? { ...w, ...keep, pendingResizeTransition: null }
                : w
            ),
          }));
        }
      }, 5000);

      set((s) => ({
        windows: s.windows.map((w) =>
          w.id === id
            ? {
                ...w,
                snapZone: options.snapZone !== undefined ? options.snapZone : (win.snapZone || null),
                maximized: options.maximized !== undefined ? options.maximized : Boolean(win.maximized),
                fullscreen: options.fullscreen !== undefined ? options.fullscreen : Boolean(win.fullscreen),
                pendingResizeTransition: {
                  from: {
                    w: Math.round(from.w),
                    h: Math.round(from.h),
                    x: Math.round(from.x ?? 0),
                    y: Math.round(from.y ?? 0),
                    deviceW: win.deviceW || from.w,
                    deviceH: win.deviceH || from.h,
                    borderRadius: from.borderRadius ?? 7,
                  },
                  to: {
                    w: Math.round(to.w),
                    h: Math.round(to.h),
                    x: Math.round(to.x ?? 0),
                    y: Math.round(to.y ?? 0),
                    borderRadius: to.borderRadius ?? 7,
                  },
                  // The picture area the window has at the START (measured; the chrome around it does not change with the size):
                  // the resize morph (windowMath.resizeMorph) needs it to know what the old frame was fitted into.
                  fromCanvas: {
                    w: Math.max(1, Math.round(win.canvasW || (from.w - FRAME_BORDER_PX))),
                    h: Math.max(1, Math.round(win.canvasH || (from.h - FRAME_CHROME_H_PX))),
                  },
                  edgeId: options.edgeId || null,
                  expectedW: options.expectedW || to.w,
                  expectedH: options.expectedH || to.h,
                  targetMode: options.mode || null,
                  snapZone: options.snapZone !== undefined ? options.snapZone : (win.snapZone || null),
                  maximized: options.maximized !== undefined ? options.maximized : Boolean(win.maximized),
                  fullscreen: options.fullscreen !== undefined ? options.fullscreen : Boolean(win.fullscreen),
                  isAwaitingFirstFrame: true,
                  isAnimating: false,
                  // resize_instant_apply: the window shows its target box at once (windowMath.awaitingFrameBox).
                  instant: Boolean(options.instant),
                  startedAt: Date.now(),
                  timeoutId,
                },
              }
            : w,
        ),
      }));
    },

    /**
     * A pending resize whose final box is decided only once the content is ready (a Workspace crop window: the task gets the
     * size Android grants, which may differ from where the drag ended): the ghost's target becomes `box`, then the frame
     * grows/shrinks to it in the same spring as a real first frame.
     */
    settlePendingResize(id, box) {
      const win = get().windows.find((w) => w.id === id);
      const trans = win?.pendingResizeTransition;
      if (!trans?.isAwaitingFirstFrame) return;
      const to = { ...trans.to, w: Math.round(box.w), h: Math.round(box.h), x: Math.round(box.x), y: Math.round(box.y) };
      set((s) => ({
        windows: s.windows.map((w) => (w.id === id ? { ...w, pendingResizeTransition: { ...trans, to } } : w)),
      }));
      get().onNewResolutionFrameArrived(id, { width: to.w, height: to.h, force: true });
    },

    onNewResolutionFrameArrived(id, { width, height, force = false }) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const trans = win.pendingResizeTransition;
      if (!trans || !trans.isAwaitingFirstFrame) return;

      // Verification check: ensure incoming frame is not a stale frame from previous resolution.
      // Any frame arriving with the old width/height while awaiting new resolution is directly discarded.
      if (!force) {
        const isOldFrame =
          trans.from.deviceW > 0 &&
          trans.from.deviceH > 0 &&
          width === trans.from.deviceW &&
          height === trans.from.deviceH &&
          (trans.to.w !== trans.from.w || trans.to.h !== trans.from.h);

        if (isOldFrame && Date.now() - trans.startedAt < 2500) {
          logger.trace(
            `%c[OpenDeX:Buffer 🗑️]%c win=${id} Eski boyuttan kalan kare çöpe atıldı (${width}x${height}). Yeni boyuttaki kareler bekleniyor...`,
            'color: #f59e0b; font-weight: bold;',
            'color: inherit;'
          );
          return;
        }
      }

      if (trans.timeoutId) {
        clearTimeout(trans.timeoutId);
      }

      logger.trace(
        `%c[OpenDeX:TRANSITION 🎬]%c win=${win.package} (${id}) Tam eşleşen yeni kare geldi -> [${trans.from.w}x${trans.from.h}] -> [${trans.to.w}x${trans.to.h}] atomik oturtma başladı!`,
        'background: #10b981; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold;',
        'color: inherit;'
      );

      // Atomic Transition (Ironclad Architecture):
      // In the exact same state update, dismiss ghost (isAwaitingFirstFrame: false)
      // and trigger the smooth spring animation to target geometry.
      // Zero 100ms limbo wait, zero aspect-ratio squish in old container!
      set((s) => ({
        windows: s.windows.map((w) =>
          w.id === id
            ? {
                ...w,
                w: trans.to.w,
                h: trans.to.h,
                x: trans.to.x,
                y: trans.to.y,
                snapZone: trans.snapZone !== undefined ? trans.snapZone : w.snapZone,
                maximized: trans.maximized !== undefined ? trans.maximized : w.maximized,
                fullscreen: trans.fullscreen !== undefined ? trans.fullscreen : w.fullscreen,
                isSnapSettling: true,
                pendingResizeTransition: {
                  ...trans,
                  isAwaitingFirstFrame: false,
                  isStabilizing: false,
                  isAnimating: true,
                  timeoutId: null,
                  // How the picture stretches while the window springs to its new size (VideoCanvas). A forced settle passes the WINDOW box
                  // as width/height, so the stream's own size is read from the window then.
                  morph: resizeMorph(trans, force ? { w: win.deviceW, h: win.deviceH } : { w: width, h: height }),
                },
              }
            : w,
        ),
      }));

      // Cleanup spring settling state after animation completes
      setTimeout(() => {
        set((s) => ({
          windows: s.windows.map((w) =>
            w.id === id && (w.pendingResizeTransition?.isAnimating || w.isSnapSettling)
              ? { ...w, isSnapSettling: false, pendingResizeTransition: null }
              : w,
          ),
        }));
      }, 550);
    },

  };
}
