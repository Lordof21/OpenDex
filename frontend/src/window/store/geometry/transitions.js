import { api } from '../../../lib/api.js';
import { getLiveSettings } from '../../../settings/liveSettings.js';
import { clearResizeBucket, isFixedMode, saveAppGeometry } from '../../windowMath/index.js';
import { settingsForWindow, targetDisplaySizeForWindow } from '../../windowModel.js';
import { isFrontendOnlyWindow } from '../../frontendOnly.js';
import { maybeWarnSmallAppWindow } from '../helpers.js';
import { logger } from '../../../lib/logger.js';
import { bookkeepingOf, endSettle, frameGeo, nextSettle, settingsOrNull } from './common.js';

/**
 * Applying a mode plan (maximize / fullscreen / snap / back to normal) to a window. One instance per store: the per-window
 * sequence numbers live here, so every caller supersedes the same in-flight transition.
 */
export function createTransitions(set, get) {
  const patchWindow = (id, patch) =>
    set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));

  const persistMode = (win, plan) => {
    // Mutlak tam ekran geçicidir: uygulama bir sonraki açılışta ondan değil, önceki kipten başlamalı.
    if (plan.mode === 'fullscreen') return;
    saveAppGeometry(win.package, { maximized: plan.mode === 'maximized', snapZone: plan.zone });
    // Yalnızca NORMAL kutu kalıcılaşır: snap/kaplama/tam ekran kutusu asla pencere geometrisi olarak yazılmaz.
    if (plan.mode === 'normal') {
      saveAppGeometry(win.package, { x: plan.box.x, y: plan.box.y, w: plan.box.w, h: plan.box.h });
    }
  };

  // Hedef geometriye anında (yaylı) geçiş — çözünürlük değişmiyorsa ya da yeniden müzakere başarısızsa.
  const applyPlanNow = (id, plan, fromGeo, toGeo) => {
    const existingTimeoutId = get().windows.find((w) => w.id === id)?.pendingResizeTransition?.timeoutId;
    if (existingTimeoutId) clearTimeout(existingTimeoutId);
    const settleId = nextSettle();
    set((s) => ({
      windows: s.windows.map((w) =>
        w.id === id
          ? {
              ...w,
              ...plan.patch,
              isSnapSettling: true,
              pendingResizeTransition: {
                from: fromGeo,
                to: toGeo,
                isAwaitingFirstFrame: false,
                isStabilizing: false,
                isAnimating: true,
                settleId,
              },
            }
          : w,
      ),
    }));
    setTimeout(() => {
      set((s) => ({
        windows: s.windows.map((w) => (w.id === id ? endSettle(w, settleId) : w)),
      }));
    }, 550);
  };

  // Kip geçişleri pencere BAŞINA sıralanır: her yeni istek öncekini geçersiz kılar (en yeni kazanır). Eskiden art arda iki
  // istek (ör. Hub "Tam ekran" + başlık "Ekranı kapla") aynı pencereyi iki ayrı yoldan, birbirinden habersiz değiştiriyordu.
  const transitionSeq = new Map();
  const nextSeq = (id) => {
    const n = (transitionSeq.get(id) || 0) + 1;
    transitionSeq.set(id, n);
    return n;
  };
  const isCurrentSeq = (id, n) => transitionSeq.get(id) === n;

  // Bir kip planının bayrakları — TÜM bayraklar birlikte yazılır: kipler birbirini dışlar (kapla ⟂ tam ekran ⟂ snap).
  const modeFlagsOf = (plan) => ({
    maximized: plan.mode === 'maximized',
    fullscreen: plan.mode === 'fullscreen',
    snapZone: plan.zone ?? null,
  });

  /**
   * Bir kip planını uygular (kaplama / tam ekran / snap / normale dönüş) — HER kip için TEK yol: kayıt defteri ve kip
   * bayrakları hemen yazılır (sonraki tıklama/plan hep son niyeti görür), arka uç kipi bildirilir, akış çözünürlüğü hedef
   * KUTU için yeniden hesaplanır. Çözünürlük değişiyorsa pencere, yeni çözünürlükte ilk kare gelene kadar eski geometride
   * tutulur (atomik oturtma); "Anında Boyutlandır" açıksa hedef kutuya hemen geçer.
   */
  async function runBoxTransition(id, plan) {
    const win = get().windows.find((w) => w.id === id);
    if (!win || !plan) return;
    const seq = nextSeq(id);

    const fromGeo = frameGeo(win);
    const toGeo = { ...plan.box, borderRadius: plan.mode === 'maximized' || plan.mode === 'fullscreen' ? 0 : 7 };
    const flags = modeFlagsOf(plan);

    // Await'ten ÖNCE yazılır: aşağıdaki müzakere erken dönse bile kayıt/yığın kaybolmaz.
    patchWindow(id, bookkeepingOf(plan.patch));
    persistMode(win, plan);
    if (!isFrontendOnlyWindow(win)) {
      // Tam ekran da bütün ekranı kaplar: arka uç için "kaplanmış" (diğer pencereler örtülü sayılır, sayfa yenilenince kaplanmış açılır).
      const backendMode = plan.mode === 'maximized' || plan.mode === 'fullscreen' ? 'maximized' : 'windowed';
      api.post('/api/windows/mode', { window_id: id, mode: backendMode }).catch(() => {});
    }

    // Bu pencerenin ETKİN ayarları: kendi çözünürlük kipi / DP kilidi genel ayarın üstünde. Canlı anlık görüntü varsa
    // BEKLEME YOK (kip aynı tikte uygulanır); yoksa pencere eski kutusunda tutulurken ayar okunur.
    let rawSettings = getLiveSettings();
    if (!rawSettings) {
      get().setPendingResizeTransition(id, fromGeo, toGeo, { ...flags, mode: plan.mode === 'maximized' ? 'maximized' : 'windowed' });
      rawSettings = await settingsOrNull();
      if (!isCurrentSeq(id, seq)) return; // daha yeni bir kip isteği devraldı
    }
    const settings = settingsForWindow(win, rawSettings);
    const isDynamic = Boolean(settings?.dynamic_resolution_enabled && !win.resolutionLocked && !win.isEcoWorkspace);

    if (isDynamic) {
      if (plan.mode === 'normal' && isFixedMode(settings?.resolution_mode)) {
        // Sabit çözünürlük kipinde normale dönüş akışı DEĞİŞTİRMEZ (yalnızca görsel geri yükleme).
        clearResizeBucket(id);
      } else {
        const live = get().windows.find((w) => w.id === id) || win;
        const target = targetDisplaySizeForWindow(live, settings, plan.box, { mode: plan.mode });
        if (plan.mode === 'maximized' && !isFixedMode(settings?.resolution_mode)) {
          maybeWarnSmallAppWindow(target.w, target.h);
        }
        // Akış boyutu AYNI kalsa da yoğunluk değişebilir (otomatik DPI pencere genişliğinin dp sınıfına bakar: aynı kovada
        // küçük pencere ⟷ kaplanmış pencere farklı DPI ister). Yalnız boyuta bakmak büyütünce eski DPI'da bırakıyordu.
        const resDiffers = target.w !== win.deviceW || target.h !== win.deviceH;
        const dpiDiffers = target.dpi != null && target.dpi !== win.dpi;
        if (resDiffers || dpiDiffers) {
          logger.trace(`[OpenDeX:MODE 🪟] win=${win.package} (${id}) → ${plan.mode}${plan.zone ? `:${plan.zone}` : ''} target=${target.w}x${target.h}@${target.dpi}DPI`);
          get().setPendingResizeTransition(id, fromGeo, toGeo, {
            ...flags,
            expectedW: target.w,
            expectedH: target.h,
            mode: plan.mode === 'maximized' ? 'maximized' : 'windowed',
            instant: Boolean(settings?.resize_instant_apply),
          });
          try {
            await get().commitResize(id, target.w, target.h, target.dpi, { settings });
          } catch {
            // commitResize zaten toast gösterdi; istenen kip yine de uygulanır (çözünürlük eski kalır) — yeni bir istek
            // devraldıysa onun durumuna dokunulmaz.
            if (isCurrentSeq(id, seq)) {
              const pending = get().windows.find((w) => w.id === id)?.pendingResizeTransition;
              if (pending?.timeoutId) clearTimeout(pending.timeoutId);
              applyPlanNow(id, plan, fromGeo, toGeo);
            }
          } finally {
            if (isCurrentSeq(id, seq)) clearResizeBucket(id);
          }
          return;
        }
      }
    }

    applyPlanNow(id, plan, fromGeo, toGeo);
  }

  return { patchWindow, nextSeq, runBoxTransition };
}
