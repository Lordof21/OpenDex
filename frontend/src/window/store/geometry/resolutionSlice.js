import {
  DEFAULT_WINDOWED,
  clearResizeBucket,
  classifyResizeBucket,
  dpiForMode,
  phoneStreamSize,
  getLastResizeBucket,
  isDynamicFitMode,
  isFixedMode,
  setLastResizeBucket,
} from '../../windowMath/index.js';
import {
  dpiPolicyOf,
  isHeaderHidden,
  modeOf,
  boxForHeaderChange,
  policyArgs,
  settingsForWindow,
  targetDisplaySizeForWindow,
} from '../../windowModel.js';
import { isMirrorPackage } from '../../mirrorPackage.js';
import { maybeWarnSmallAppWindow } from '../helpers.js';
import { settingsOrNull, viewportCtx } from './common.js';

/** Re-negotiating open windows' stream resolution after a settings change, and keeping their boxes right when a header comes or goes. */
export function createResolutionSlice(set, get) {
  return {
    // Fired once, right after the user turns "gerçek çözünürlük iste" ON, OR
    // after any OTHER resolution-affecting setting changes (mode, custom DPI,
    // target DP) — mirrors what a manual ResizeHandle drag on that exact
    // window (or a maximize/restore toggle) would already compute, just
    // triggered by a Settings change instead of a pointer gesture.
    //
    // Both maximized AND windowed panels are retargeted: a windowed panel's CSS BOX
    // (genuinely the user's choice) is never resized here, only the RESOLUTION
    // requested to fill it. Only minimized/frozen windows are skipped — a
    // minimized/occluded/thermal-paused window must not be force-unfrozen by a
    // settings change.
    //
    // `onlyId`: yalnızca o pencere (odaktaki pencerenin DPI politikası / başlık kipi değişince).
    // `explicitMode`: kullanıcı çözünürlük KİPİNİ seçti (DeX Ayarları › Çözünürlük Stratejisi): "DP kilidi" yoğunluğu tutar, kipin akışa
    // ulaşmasını engellemez — kilitli pencere de yeni kipin boyutunu alır (yoğunluğu aynı kalır). Eskiden kilitli pencere atlanır,
    // kip ancak bir sonraki elle boyutlandırmada etki ederdi.
    // `explicitDpi`: değişiklik kullanıcının AÇIK yoğunluk isteği (DPI politikası). "DP kilidi" yoğunluğu boyutlandırmada
    // sabit tutar; kullanıcının kendi isteğini engellemez — istek uygulanır, kilit yeni değeri tutar.
    /**
     * The header (hover ↔ pinned, per window or the global setting) appeared or disappeared since the box was last sized: the PICTURE keeps
     * its size and place (the window grows upward by the header's height, or — pressed against the top — is pushed down), so nothing is
     * squeezed and the stream is not re-asked. Only a free window's box follows; a maximized / snapped one keeps its box (its saved
     * restore box is corrected so it comes back right).
     */
    reconcileHeaderBoxes(globalSettings, onlyId = null) {
      set((s) => ({
        windows: s.windows.map((win) => {
          if (onlyId && win.id !== onlyId) return win;
          // The decision WITHOUT the window mode: a maximized window has no header row, but that is not a header change.
          const hidden = isHeaderHidden({ ...win, maximized: false, fullscreen: false }, globalSettings);
          if (win.headerHiddenApplied === undefined) return { ...win, headerHiddenApplied: hidden };
          if (win.headerHiddenApplied === hidden) return win;
          const next = { ...win, headerHiddenApplied: hidden };
          if (modeOf(win) === 'normal' && !win.minimized) {
            const box = boxForHeaderChange({ x: win.x, y: win.y, w: win.w, h: win.h }, { hidden, top: 0, push: win.headerPush || 0 });
            return { ...next, x: box.x, y: box.y, w: box.w, h: box.h, headerPush: box.push };
          }
          if (win._prevH > 0) {
            const prev = boxForHeaderChange({ x: win._prevX, y: win._prevY, w: win._prevW, h: win._prevH }, { hidden, top: 0 });
            return { ...next, _prevY: prev.y, _prevH: prev.h };
          }
          return next;
        }),
      }));
    },

    async applyDynamicResolutionToOpenWindows({ onlyId = null, explicitDpi = false, explicitMode = false } = {}) {
      const globalSettings = await settingsOrNull();
      if (!globalSettings) return;
      get().reconcileHeaderBoxes(globalSettings, onlyId);
      const ctx = viewportCtx();
      // Kip kararları PENCERE BAŞINA: bir pencere sabit 1080p'de, yanındaki dinamikte olabilir (settingsForWindow).
      const effective = (win) => settingsForWindow(win, globalSettings);

      if (get().windows.some((w) => (!onlyId || w.id === onlyId) && !isFixedMode(effective(w)?.resolution_mode))) {
        maybeWarnSmallAppWindow(ctx.work.w, ctx.work.h);
      }

      /**
       * Per-window target. A windowed panel's CSS box (win.w/win.h) is NEVER
       * grown or shrunk here — only the requested RESOLUTION for that
       * already-chosen box is recomputed, exactly as a manual drag on this
       * same window would. `bucket` is attached (dynamic/bucket mode only) so
       * the dedupe filter and the commit loop below can anchor/update the same
       * hysteresis a manual drag relies on (see Grip.commitBucket).
       */
      const targetFor = (win) => {
        const settings = effective(win);
        const fitMode = isDynamicFitMode(settings?.resolution_mode);
        const fixedModeActive = isFixedMode(settings?.resolution_mode);
        const winMode = modeOf(win);

        if (winMode === 'maximized' || winMode === 'fullscreen') {
          const box = winMode === 'fullscreen' ? ctx.full : ctx.work;
          return targetDisplaySizeForWindow(win, settings, box, { mode: winMode, ignoreDpLock: explicitDpi });
        }

        const boxW = win.w || DEFAULT_WINDOWED.w;
        const boxH = win.h || DEFAULT_WINDOWED.h;

        const phone = phoneStreamSize(effective(win)?.resolution_mode || settings?.resolution_mode, policyArgs(dpiPolicyOf(win, settings)));
        if (phone) return phone;

        if (fixedModeActive || fitMode) {
          return targetDisplaySizeForWindow(win, settings, { w: boxW, h: boxH }, { mode: winMode, ignoreDpLock: explicitDpi });
        }

        // Plain 'dynamic': the same bucket table + hysteresis anchor a manual
        // ResizeHandle drag on this window would use.
        const policy = dpiPolicyOf(win, settings);
        const { customDpi, targetDp, phoneScale, autoDensity } = policyArgs(policy);
        const anchor = getLastResizeBucket(win.id);
        const bucket = classifyResizeBucket(anchor, boxW, boxH);
        const dpi = dpiForMode(
          settings?.resolution_mode || 'dynamic', customDpi, targetDp, bucket.w, bucket.h, boxW, phoneScale, autoDensity,
        );
        return { w: bucket.w, h: bucket.h, dpi, bucket };
      };

      // "Already at the target" differs by mode: the size-seeking modes accept
      // a stream that already meets or exceeds the target (more supersampling
      // never hurts), but dynamic_fit is about matching an aspect ratio
      // exactly, so only a genuine match — density included — may be skipped.
      // The bucket path additionally skips on a matching ANCHOR even when
      // deviceW/H doesn't literally equal it (the bucket table's own
      // Medium==Large collapse, or an encoder max_size scale-down) — the same
      // shortcut Grip.commitBucket already relies on for a manual drag.
      const targets = get().windows
        .filter((win) => !onlyId || win.id === onlyId)
        .filter((win) => !win.minimized && !win.frozen && !win.resolutionLocked && (explicitDpi || explicitMode || !effective(win)?.dp_lock_enabled))
        .filter((win) => !isMirrorPackage(win.package))
        .map((win) => ({ win, target: targetFor(win) }))
        .filter(({ win, target }) => {
          if (!target) return false;
          // The shortcuts below ("the stream already meets the target", "the bucket anchor already matches") hold only
          // for a stream sized under THIS mode. After a mode switch (Dinamik‑Fix → Dinamik / 1080p …) the stream's size
          // and the anchor are the old mode's: a 2304×1296 Dinamik‑Fix stream "meets" 1920×1080, and the bucket anchor
          // predates Dinamik‑Fix — the switch was skipped and never reached the phone. (Unknown — a window synced from
          // the backend after a reload — keeps the shortcuts; its first commit records the mode.)
          if (win.streamMode && win.streamMode !== (effective(win)?.resolution_mode || 'dynamic')) return true;
          if (target.exact) return !(win.deviceW === target.w && win.deviceH === target.h && (win.dpi == null || win.dpi === target.dpi));
          if (isDynamicFitMode(effective(win)?.resolution_mode)) {
            return !(win.deviceW === target.w && win.deviceH === target.h && (win.dpi == null || win.dpi === target.dpi));
          }
          if (!win.maximized && target.bucket) {
            const anchor = getLastResizeBucket(win.id);
            if (
              anchor &&
              anchor.aspectClassIdx === target.bucket.aspectClassIdx &&
              anchor.sizeTierIdx === target.bucket.sizeTierIdx &&
              (anchor.dpi == null || anchor.dpi === target.dpi)
            ) {
              return false;
            }
          }
          const dpiMatches = win.dpi == null || win.dpi === target.dpi;
          const sizeMatches = win.deviceW >= target.w && win.deviceH >= target.h;
          return !(sizeMatches && dpiMatches);
        });

      for (const { win, target } of targets) {
        try {
          await get().commitResize(win.id, target.w, target.h, target.dpi, { settings: effective(win) });
          if (!win.maximized && target.bucket) {
            // Record the bucket this settings-driven reconfigure landed on, so
            // the NEXT MANUAL drag's hysteresis anchors to reality instead of
            // whatever bucket predates this update.
            setLastResizeBucket(win.id, target.bucket.aspectClassIdx, target.bucket.sizeTierIdx, target.dpi);
          }
        } catch {
          // commitResize already paused the window and surfaced a toast.
        } finally {
          if (win.maximized) {
            // Maximize's target isn't bucket-based — clear any stale anchor so
            // a later restore-to-windowed drag classifies fresh instead of
            // hysteresis-anchoring to whatever bucket predates this update.
            clearResizeBucket(win.id);
          }
        }
      }
    },

  };
}
