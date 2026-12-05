// Güncellemeler uygulamasının durumu. Tek gerçek kaynak arka ucun anlık görüntüsüdür (GET /api/updates); bu mağaza onu tutar,
// kullanıcının eylemlerini (denetle / atla) arka uca iletir ve "yeni sürüm hazır, tekrar hatırlatılsın mı?" penceresini yönetir.
// Arka uca ulaşılamaması (uygulamanın kendi arka ucu) GitHub hatasından AYRI tutulur: `unreachable`.
import { create } from 'zustand';
import { updatesApi } from './updatesApi.js';
import { useSystemStore } from '../state/systemStore.js';
import { UPDATES_PACKAGE } from '../window/updatesWindow.js';
import { t } from '../i18n/index.js';
import { logger } from '../lib/logger.js';

// windowStore'u İÇE AKTARMAZ (AppIcon bu mağazayı okur; pencere mağazası geri dönüp ikonu içe aktarırdı): gerektiği an yüklenir.
const openUpdatesApp = async () => {
  const { useWindowStore } = await import('../window/windowStore.js');
  useWindowStore.getState().openWindow({ package: UPDATES_PACKAGE, display_name: t('common.guncellemeler') });
};

export const useUpdatesStore = create((set, get) => ({
  snap: null,            // son anlık görüntü (arka uçtan)
  loaded: false,
  checking: false,       // bu penceredeki "Şimdi denetle" sürerken
  unreachable: false,    // uygulamanın kendi arka ucu yanıt vermedi (GitHub değil)
  announced: null,       // {version, security} — "yeni sürüm hazır" penceresi açıkken (UpdateAvailableDialog)

  /** Anlık görüntüyü okur (GitHub'a gitmez). Başarısızsa eskisini korur. */
  async load() {
    try {
      const snap = await updatesApi.get();
      set({ snap, loaded: true, unreachable: false });
      return snap;
    } catch (err) {
      logger.warn('updates', 'anlık görüntü okunamadı', err);
      set({ loaded: true, unreachable: true });
      return null;
    }
  },

  /** "Şimdi denetle". GitHub'a sorar; yanıt gelene dek `checking`. */
  async check() {
    if (get().checking) return get().snap;
    set({ checking: true });
    try {
      const snap = await updatesApi.check();
      set({ snap, unreachable: false });
      return snap;
    } catch (err) {
      logger.warn('updates', 'denetim isteği başarısız', err);
      set({ unreachable: true });
      return null;
    } finally {
      set({ checking: false });
    }
  },

  async skip(version) {
    return get().applySnapshot(await updatesApi.skip(version).catch(() => null));
  },

  async unskip() {
    return get().applySnapshot(await updatesApi.unskip().catch(() => null));
  },

  applySnapshot(snap) {
    if (snap) set({ snap, unreachable: false });
    return snap;
  },

  /**
   * Arka ucun `update_available` olayı (bir denetim, internet varken, yeni sürüm buldu; uygulamanın her AÇILIŞINDA bir kez gelir):
   * "tekrar hatırlatılsın mı?" penceresi. Noktayı anlık görüntü taşır. Kullanıcı o sürümü atladıysa pencere açılmaz.
   */
  async onAvailable(payload) {
    const snap = await get().load();
    const latest = snap?.latest;
    const version = payload?.version || latest?.version;
    if (!version || !latest || snap.latest_skipped || latest.version !== version) return;
    set({ announced: { version, security: Boolean(payload?.security ?? latest.security) } });
  },

  /** "Hatırlat" (ve Esc): pencere kapanır; hiçbir şey kaydedilmez — bir sonraki açılışta yine sorulur. */
  remindLater() {
    set({ announced: null });
  },

  /** "Hatırlatma": bu sürüm atlanır (daha yenisi çıkınca yine sorulur; Güncellemeler'den geri alınır). */
  async skipAnnounced() {
    const version = get().announced?.version;
    set({ announced: null });
    if (version) await get().skip(version);
  },

  /** "Ayrıntılar": Güncellemeler açılır; hatırlatma sürer (bir sonraki açılışta yine sorulur). */
  openDetails() {
    set({ announced: null });
    openUpdatesApp();
  },

  /** Açılışta: önceki sürümden daha yenisi çalışıyorsa "güncellendi" toast'ı (bir kez), sonra arka uca "gösterildi" der. */
  async announceUpdated() {
    const snap = get().snap;
    if (!snap?.updated_from) return;
    useSystemStore.getState().pushToast(
      t('updates.toast_updated', { from: snap.updated_from, version: snap.current }),
      { tone: 'success', onClick: openUpdatesApp, durationMs: 9000 },
    );
    get().applySnapshot(await updatesApi.acknowledge().catch(() => null));
  },
}));

export { openUpdatesApp };
