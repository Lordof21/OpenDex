import { saveAppGeometry } from '../../windowMath/index.js';
import {
  DPI_FOLLOW,
  dynamicDpModeOf,
  nextDynamicDpMode,
  nextPrelandingMode,
  normalizeDpiPolicy,
  normalizeHeaderMode,
  normalizeWindowOverrides,
  prelandingModeOf,
  settingsForWindow,
} from '../../windowModel.js';
import { normalizeFitMode } from '../../fitModes.js';
import { isMirrorPackage } from '../../mirrorPackage.js';
import { isFrontendOnlyWindow } from '../../frontendOnly.js';
import { settingsOrNull } from './common.js';

/** A window's own settings on top of the global ones: resolution lock, DPI policy, pre-landing, header mode, overrides, fit mode. */
export function createWindowSettingsSlice(set, get, { patchWindow }) {
  return {
    /**
     * Ekran kilidi (Hub): akışın px + DPI'ını sabitler — kilitliyken hiçbir yeniden müzakere istenmez (boyutlandırma,
     * kapla/tam ekran, ayar değişimi); pencere ise serbest kalır ve görüntü sığdırılır. Ayna (telefon ekranı), Dosyalar ve
     * kırpma pencereleri için anlamsızdır (akışı pencereye bağlı değildir) → yok sayılır.
     */
    toggleResolutionLock(id) {
      const win = get().windows.find((w) => w.id === id);
      if (!win || win.isEcoWorkspace || isFrontendOnlyWindow(win) || isMirrorPackage(win.package)) return;
      const isUnlocking = win.resolutionLocked;

      set((s) => {
        const windows = s.windows.map((w) => {
          if (w.id === id) {
            const resolutionLocked = !w.resolutionLocked;
            saveAppGeometry(w.package, { resolutionLocked });
            return { ...w, resolutionLocked };
          }
          return w;
        });
        return { windows };
      });

      if (isUnlocking) {
        // Re-evaluate resolution targets now that the window is free to resize
        get().applyDynamicResolutionToOpenWindows();
      }
    },

    // ---------------------------------------------------------------- DPI politikası

    /**
     * Pencerenin DPI politikası: { mode: 'auto' } | { mode: 'custom', dpi } | { mode: 'target', dp }.
     * Pencere başına kalıcıdır (yeniden açılınca hatırlanır); iki mod aynı anda var OLAMAZ.
     * Yalnızca BU pencere yeniden müzakere edilir.
     */
    async setWindowDpiPolicy(id, policy) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const next = normalizeDpiPolicy(policy);
      // Açıkça "Oto" (Hub "Dinamik DP: Açık" / DeX Ayarları "Oto") seçmek, yoğunluğun boyuta uymasını İSTEMEKTİR; "Flex DP kilidi" ise
      // boyutlandırmada yoğunluğu sabit tutar. İkisi aynı pencerede birlikte etkin kalırsa seçim sessizce işlemez ("Oto açık ama dp
      // gelmiyor, Oto'ya basınca geliyor"): bu pencerenin kendi kilidi bırakılır. Genel ayara dokunulmaz — genel kilit açıksa yalnız bu pencere
      // "Serbest" yazılır, kapalıysa pencerenin kendi katmanı silinir ("Genele uy").
      let overrides = win.overrides;
      if (next.mode === 'auto') {
        const globalSettings = await settingsOrNull();
        if (settingsForWindow(win, globalSettings)?.dp_lock_enabled) {
          const draft = { ...normalizeWindowOverrides(win.overrides) };
          if (globalSettings?.dp_lock_enabled) draft.dp_lock_enabled = false;
          else delete draft.dp_lock_enabled;
          overrides = normalizeWindowOverrides(draft);
        }
      }
      saveAppGeometry(win.package, overrides !== win.overrides ? { dpiPolicy: next, overrides } : { dpiPolicy: next });
      patchWindow(id, overrides !== win.overrides ? { dpiPolicy: next, overrides } : { dpiPolicy: next });
      await get().applyDynamicResolutionToOpenWindows({ onlyId: id, explicitDpi: true });
    },

    /**
     * Hub "Dinamik DP": Genele uy → Açık (otomatik yoğunluk) → Kapalı (mevcut yoğunluğa SABİTLE) → Genele uy.
     * "Genele uy" pencereyi genel ayara geri bağlar (policy { mode: 'follow' }); yoğunluk bilinmiyorsa Kapalı atlanır.
     */
    async cycleDynamicDp(id) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const next = nextDynamicDpMode(dynamicDpModeOf(win));
      return get().setDynamicDpMode(id, next === 'off' && !(Number(win.dpi) > 0) ? 'follow' : next);
    },

    /** Hub "Dinamik DP" seçimi: 'follow' | 'on' (otomatik yoğunluk) | 'off' (mevcut yoğunluğa sabitle — yoğunluk bilinmiyorsa yapılmaz). */
    async setDynamicDpMode(id, mode) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      if (mode === 'on') return get().setWindowDpiPolicy(id, { mode: 'auto' });
      if (mode === 'off') {
        if (!(Number(win.dpi) > 0)) return;
        return get().setWindowDpiPolicy(id, { mode: 'custom', dpi: Math.round(Number(win.dpi)) });
      }
      return get().setWindowDpiPolicy(id, DPI_FOLLOW);
    },

    // ---------------------------------------------------------------- telefona aktarım

    /**
     * Pencerenin kendi ön-iniş seçimi (DeX Ayarları › Pencere, Hub): 'follow' (Genele uy: anahtar silinir) | 'auto' | 'on' | 'off'.
     * Paket başına kalıcıdır; akışı etkilemez (yeniden müzakere yok) — seçim bir sonraki «Telefona aktar» isteğiyle gider.
     */
    async setWindowPrelanding(id, mode) {
      return get().setWindowOverride(id, 'handoff_prelanding', mode === 'follow' ? null : mode, { apply: false });
    },

    /** Hub "Ön-iniş" satırı: Genele uy → Otomatik → Açık → Kapalı → Genele uy. */
    async cyclePrelanding(id) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      return get().setWindowPrelanding(id, nextPrelandingMode(prelandingModeOf(win)));
    },

    // ---------------------------------------------------------------- başlık

    /** Pencerenin başlık kipi: 'follow' (genel ayara uy) | 'pinned' (sabit) | 'hover'. Tuval boyu değiştiği için akış yeniden hesaplanır. */
    async setHeaderMode(id, mode) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const next = normalizeHeaderMode(mode);
      // The box is sized for the header as it is NOW: that is noted first, so the change below is seen as a change (and the window
      // grows around the picture instead of the header squeezing it).
      const globalSettings = await settingsOrNull();
      if (globalSettings) get().reconcileHeaderBoxes(globalSettings, id);
      saveAppGeometry(win.package, { headerMode: next });
      patchWindow(id, { headerMode: next });
      await get().applyDynamicResolutionToOpenWindows({ onlyId: id });
    },

    /**
     * Pencerenin genel ayarın üstündeki kendi değeri (DeX Ayarları › Bu pencere): `key` ∈ WINDOW_OVERRIDE_KEYS,
     * `value` null → "Genele uy" (anahtar silinir). Kalıcıdır (paket başına) ve YALNIZ bu pencere yeniden müzakere
     * edilir; backend'e giden tek şey bu pencerenin yeni akış boyutu ve yoğunluğudur.
     */
    async setWindowOverride(id, key, value, { apply = true } = {}) {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      const draft = { ...normalizeWindowOverrides(win.overrides) };
      if (value === null || value === undefined) delete draft[key];
      else draft[key] = value;
      const next = normalizeWindowOverrides(draft);
      saveAppGeometry(win.package, { overrides: next });
      patchWindow(id, { overrides: next });
      // `apply: false` («Gerçek Çözünürlük» kapalı): tercih kalıcı olur, akış bir sonraki müzakerede uygulanır.
      // A resolution MODE chosen by the user reaches the stream even under the DP lock (the lock holds the DENSITY, see
      // applyDynamicResolutionToOpenWindows `explicitMode`); other overrides keep the lock's rule.
      if (apply) await get().applyDynamicResolutionToOpenWindows({ onlyId: id, explicitMode: key === 'resolution_mode' });
    },

    setWindowFitMode(id, mode) {
      const key = normalizeFitMode(mode);
      const win = get().windows.find((w) => w.id === id);
      if (win) {
        saveAppGeometry(win.package, { videoFitMode: key });
      }
      set((s) => ({
        windows: s.windows.map((w) => (w.id === id ? { ...w, videoFitMode: key } : w)),
      }));
    },

  };
}
