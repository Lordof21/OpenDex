// Yeni sürüm denetimi (arka uç: app/updates/, uçlar /api/updates*). OpenDeX yalnızca bilgilendirir — indirme/kurulum yok.
import { api } from '../lib/api.js';

export const updatesApi = {
  /** Anlık görüntü (bellekten; GitHub'a gitmez): {current, install, phase, status, latest, newer[], current_release, recent[],
   *  skipped_version, latest_skipped, last_checked_at, last_ok_at, next_check_at, error, auto_check, channel, policy_disabled,
   *  updated_from, dev_fake_current, releases_url}. Zamanlar saniye (epoch). */
  get: () => api.get('/api/updates'),
  /** "Şimdi denetle": GitHub'a sorar (≤ ~30 sn) ve anlık görüntüyü döndürür. */
  check: () => api.post('/api/updates/check'),
  skip: (version) => api.post('/api/updates/skip', { version }),
  unskip: () => api.post('/api/updates/unskip'),
  /** "güncellendi" bildirimi gösterildi. */
  acknowledge: () => api.post('/api/updates/acknowledge'),
};
