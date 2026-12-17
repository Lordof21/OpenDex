import { api } from '../../../lib/api.js';
import { useSystemStore } from '../../../state/systemStore.js';
import { DEFAULT_WINDOWED, FRAME_BORDER_PX, FRAME_CHROME_H_PX } from '../../windowMath/index.js';
import { isHeaderHidden, settingsForWindow } from '../../windowModel.js';
import { logger } from '../../../lib/logger.js';
import { t } from '../../../i18n/index.js';
import { cappedNotified, settingsOrNull } from './common.js';

/** The one call that asks the backend for a new stream size and density for a window. */
export function createCommitResizeSlice(set, get) {
  return {
    /**
     * Akış çözünürlüğünü (w×h, dpi) arka uçta değiştirir. `w,h` AKIŞ boyutudur: pencerenin CSS kutusuna YAZILMAZ
     * ve kalıcı pencere geometrisi olarak saklanmaz — kutu geçiş planı / ilk-kare oturtması (setPendingResizeTransition
     * → onNewResolutionFrameArrived) tarafından yönetilir.
     *
     * `settings`: çağıranın ZATEN elinde tuttuğu (etkin) ayarlar. Verildiğinde kritik yola ek bir `GET /api/settings`
     * turu girmez; yalnız ayarı olmayan bir çağıran için bir kez okunur.
     */
    async commitResize(id, w, h, dpi, { settings } = {}) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      // Hard guard, independent of resolutionLocked: the Eco Workspace
      // container's id ('eco-workspace') is frontend-only and has no
      // backend window — id-only lookups exist server-side but this must
      // never even attempt one. The shared VD's resolution is fixed and
      // shared across every member task by design; resolutionLocked alone
      // isn't enough to rely on here since the generic per-window lock
      // toggle can flip it (real-device bug: toggling it off -> 404
      // "Pencere bulunamadı", resize silently failed).
      if (win.isEcoWorkspace) return;
      if (win.resolutionLocked) return;
      const resolved = settings ?? await settingsOrNull();

      // Safe default: when dynamic resolution is off, stay purely visual — no backend display reconfiguration.
      if (resolved && resolved.dynamic_resolution_enabled === false) return;

      // The app stands on the PHONE: no request now (each one changed the display's density and size and re-fitted the window's frame
      // to the result — a loop that moved the DeX window around; field log 2026-10-20: nine requests in 40 s). The exact pixels the
      // window wants are kept, and "geri al" sends them, so the window comes back at its own size.
      if (win.handoffToPhone) {
        const pending = { w, h, dpi: dpi ?? null };
        set((state) => ({ windows: state.windows.map((x) => (x.id === id ? { ...x, pendingDisplay: pending } : x)) }));
        // The drag released a "waiting for the first frame of the new size" transition (ResizeHandle.onPointerUp), and no frame of any
        // new size is coming — the stream is not resized now. Left open it timed out after 5 s ("cihaz yanıt vermedi" toast) and the
        // window jumped back to where the drag started. Settle it now: the window takes the box the user dragged it to.
        get().onNewResolutionFrameArrived(id, { width: w, height: h, force: true });
        return;
      }

      // Only reachable when dynamic_resolution_enabled — ResizeHandle is not
      // rendered otherwise. Triggers a MediaCodec reconfigure server-side.
      // `dpi` is optional: omitted for a plain drag (keeps the session's
      // current density), computed by maximizedTargetSize() for a deliberate
      // tablet-sized request.
      logger.trace(`[OpenDeX Resize:REQ 📐] win=${id} (${win.package}) -> req=${w}x${h} @ dpi=${dpi ?? 'auto'}`);
      let handle;
      try {
        handle = await api.post('/api/windows/resize', { window_id: id, w, h, dpi });
        if (handle?.superseded) {
          // A newer resize for this window overtook this one at the backend's resize gate (resize_gate.py): nothing
          // reached the phone. Leave deviceW/H/dpi alone — the newer request reports the real stream and its first
          // frame settles the pending transition.
          logger.trace(`[OpenDeX Resize:SUPERSEDED] win=${id} req=${w}x${h} — daha yeni istek uygulanacak`);
          return;
        }
        if (handle?.deferred) {
          // The window's video pump ended while this resize waited for its confirmation (its server stopped or
          // died): nothing was applied now — the asked size is kept for the next encoder start — and this stream
          // will bring no frame of any new size. Close the pending transition now instead of letting its timeout
          // report a device that "did not answer"; whatever ended the pump drives the window from here.
          logger.trace(`[OpenDeX Resize:DEFERRED] win=${id} req=${w}x${h} — sonraki encoder başlangıcına ertelendi`);
          get().onNewResolutionFrameArrived(id, { width: w, height: h, force: true });
          return;
        }

        // The asked size was over the phone's pixel ceiling (backend display_limits) and went out smaller: say so, once per episode.
        if (handle?.capped_by_limit) {
          if (!cappedNotified.has(id)) {
            cappedNotified.add(id);
            useSystemStore.getState().pushToast?.(t('window.cozunurluk_siniri_asildi', {
              requested: `${w}×${h}`,
              applied: `${handle.display_w}×${handle.display_h}`,
              limit: ((handle.max_display_pixels || 0) / 1e6).toFixed(1),
            }));
          }
        } else {
          cappedNotified.delete(id);
        }

        // --- OpenDeX Precision Pixel Audit (React Window vs Phone Virtual Display) ---
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio > 0) ? window.devicePixelRatio : 1;
        const hidden = isHeaderHidden(win, resolved);
        const chromeDw = win.maximized || win.fullscreen ? 0 : FRAME_BORDER_PX;
        const chromeDh = win.maximized || win.fullscreen ? 0 : hidden ? FRAME_BORDER_PX : FRAME_CHROME_H_PX;
        const curWindowW = win.w || DEFAULT_WINDOWED.w;
        const curWindowH = win.h || DEFAULT_WINDOWED.h;
        const canvasW_css = Math.max(1, Math.round(win.canvasW || (curWindowW - chromeDw)));
        const canvasH_css = Math.max(1, Math.round(win.canvasH || (curWindowH - chromeDh)));
        const reactPhysicalW = Math.round(canvasW_css * dpr);
        const reactPhysicalH = Math.round(canvasH_css * dpr);
        const reactTotalPixels = reactPhysicalW * reactPhysicalH;

        const phoneW = handle.display_w || w;
        const phoneH = handle.display_h || h;
        const phoneTotalPixels = phoneW * phoneH;

        const diffPct = ((phoneTotalPixels - reactTotalPixels) / reactTotalPixels) * 100;
        const diffSign = diffPct > 0 ? '+' : '';
        let statusDesc = '';
        let badgeStyle = '';

        if (diffPct > 3) {
          statusDesc = t('window.value_fazla_supersampling_telefon', { value: diffPct.toFixed(1), value2: diffPct.toFixed(1) });
          badgeStyle = 'color: #38bdf8; font-weight: bold;';
        } else if (diffPct < -3) {
          statusDesc = t('window.value_az_downsampling_telefon_ekrani', { value: Math.abs(diffPct).toFixed(1), value2: Math.abs(diffPct).toFixed(1) });
          badgeStyle = 'color: #f59e0b; font-weight: bold;';
        } else {
          statusDesc = t('window.0_tam_eslesme_1_1_birebir_piksel');
          badgeStyle = 'color: #10b981; font-weight: bold;';
        }

        logger.trace(
          `%c[PixelAudit 📐] ${win.package}%c\n` +
          `  🖥️ React Penceresi : ${curWindowW}x${curWindowH} CSS px (Canvas: ${canvasW_css}x${canvasH_css} px | Fiziksel: ${reactPhysicalW}x${reactPhysicalH} px @ ${dpr.toFixed(2)}x DPR)\n` +
          `  📱 Telefon Rezervi : ${phoneW}x${phoneH} px (${(phoneTotalPixels / 1_000_000).toFixed(2)} MP @ ${dpi ?? win.dpi ?? 'auto'} DPI)\n` +
          `  📊 Piksel Dengesi  : %c${diffSign}${diffPct.toFixed(1)}% -> ${statusDesc}`,
          'background: #0284c7; color: #fff; padding: 2px 6px; border-radius: 4px; font-weight: bold;',
          'color: inherit;',
          badgeStyle
        );
      } catch (err) {
        logger.error('resize', `commitResize başarısız win=${id}`, err?.response?.data || err?.message || err);
        useSystemStore
          .getState()
          .pushToast(t('window.yeniden_boyutlandirma_basarisiz_oldu'));
        throw err;
      }
      set((s) => ({
        windows: s.windows.map((wItem) =>
          wItem.id === id
            ? {
                ...wItem,
                deviceW: handle.display_w,
                deviceH: handle.display_h,
                dpi: dpi != null ? dpi : wItem.dpi,
                streamMode: settingsForWindow(wItem, resolved)?.resolution_mode || wItem.streamMode,
              }
            : wItem,
        ),
      }));
      // The stream kept the size the pending transition started from — the encoder rounded the request to the
      // current size, or only the density changed. The frame that normally settles the transition is the first one
      // of a NEW size (VideoCanvas ignores frames of the starting size), and none is coming: settle it now.
      const trans = get().windows.find((wItem) => wItem.id === id)?.pendingResizeTransition;
      if (trans?.isAwaitingFirstFrame && handle.display_w === trans.from.deviceW && handle.display_h === trans.from.deviceH) {
        get().onNewResolutionFrameArrived(id, { width: handle.display_w, height: handle.display_h, force: true });
      }
      // A successful resize is exactly the moment window_manager.py's flex
      // probe (first attempt) resolves flex_display_supported from null to
      // True/False — refresh so ResizeHandle can pick up live-drag eligibility
      // without waiting for the next device_connected event (which may never
      // come again this session). Skipped once already confirmed true: no
      // point re-fetching on every single resize forever.
      if (useSystemStore.getState().deviceProfile?.flex_display_supported !== true) {
        api
          .get('/api/device/profile')
          .then((profile) => useSystemStore.getState().setDeviceProfile(profile))
          .catch(() => {});
      }
    },
  };
}
