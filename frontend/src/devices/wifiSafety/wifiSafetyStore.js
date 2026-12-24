// 5555 ile bağlanmadan ÖNCE (USB'den Wi-Fi'ye geçiş, kayıtlı cihaza yeniden bağlanma, elle IP:5555) ağ incelenir ve kullanıcıya üç yol
// sunulur (eşleştirme koduyla bağlan · devam · vazgeç); pencere HER seferinde çıkar: kendi ağında sakin tonda, ortak/açık/kalabalık ağda uyarı tonunda. Bu depo yalnız karar akışını taşır: incelemeyi ister, sonucu önbelleğe alır, gerekirse pencereyi açar ve kullanıcının
// cevabını çağıran eyleme (deviceHubStore.switchLink, ManualIpEntry) bir Promise olarak döndürür.
import { create } from 'zustand';
import { api } from '../../lib/api.js';
import { UNMEASURED } from './wifiSafetyModel.js';

// Eski sürümün "bu benim ağım" belleği: artık yok (pencere her seferinde çıkar), kalıntı silinir.
try { window.localStorage.removeItem('opendex.trustedNetworks'); } catch { /* depolama yok */ }

export const CHECK_TIMEOUT_MS = 10000;
/** Aynı ağın incelemesi bu süre geçerli: Cihaz Merkezi açılınca ısıtılan sonuç, tıklama anında bekletmeden kullanılır. */
export const CACHE_MS = 45000;

let cache = null;      // { at, assessment }
let inflight = null;   // Promise<assessment>
let pending = null;    // Promise<'continue' | 'pair' | 'cancel'> — açık pencerenin cevabı

async function load({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.assessment;
  if (!inflight) {
    inflight = (async () => {
      try {
        const result = await Promise.race([
          api.get('/api/pairing/network-assessment'),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS)),
        ]);
        if (!result || typeof result.level !== 'string') throw new Error('bad answer');
        cache = { at: Date.now(), assessment: result };
        return result;
      } catch {
        return UNMEASURED;   // okunamadı: önbelleğe alınmaz, bir sonraki seferde yeniden denenir
      } finally {
        inflight = null;
      }
    })();
  }
  return inflight;
}

export const useWifiSafetyStore = create((set, get) => ({
  dialog: null,   // { assessment, resolve } — pencere açıkken

  /** Cihaz Merkezi / 5555 kartı açılınca çağrılır: kullanıcı tıklayana dek inceleme bitmiş olur. Sessizdir, asla hata fırlatmaz. */
  warm() {
    load().catch(() => {});
  },

  /** The same look, for a surface that only shows something when the network calls for it (the pairing window). */
  look: () => load(),

  /**
   * 5555'e geçmeden önce çağrılır. 'continue' | 'pair' | 'cancel' döner.
   * Pencere her ağda ve her seferinde açılır (güvenlik tercihi: şifresiz kapı sessizce açılmaz).
   */
  async decide({ onChecked } = {}) {
    if (pending) return pending;
    const assessment = await load();
    onChecked?.(assessment);       // the look is over (the caller stops saying "checking"); a dialog may follow
    if (pending) return pending;   // a second press while the first was still being checked: one dialog, one answer
    pending = new Promise((resolve) => set({ dialog: { assessment, resolve } }));
    return pending;
  },

  /** Pencerenin cevabı: 'continue' | 'pair' | 'cancel'. */
  answer(choice) {
    const dialog = get().dialog;
    if (!dialog) return;
    set({ dialog: null });
    pending = null;
    dialog.resolve(choice);
  },
}));

/** Yalnız testler için. */
export function resetWifiSafety() {
  cache = null;
  inflight = null;
  pending = null;
  useWifiSafetyStore.setState({ dialog: null });
}
