// Güncellemeler uygulamasının SAF mantığı: arka uç anlık görüntüsü → ekranın söyleyeceği (başlık, ton, eylemler, hata metni).
// Çizim yok, ağ yok, saat dışarıdan verilir — hepsi tablo-güdümlü test edilir (tests/updates.test.js).
import { t } from '../i18n/index.js';

// ── biçimleme ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "46 MB" — Windows'un gösterdiği gibi 1024 tabanlı. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

/** "15 Kasım 2026" (kullanıcının yerel biçimiyle). Okunamayan tarih → ''. */
export function formatDate(iso) {
  const time = Date.parse(iso || '');
  if (!Number.isFinite(time)) return '';
  try {
    return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return '';
  }
}

/** Saniye (epoch) → "az önce" / "5 dk önce" / "3 sa önce" / "2 gün önce". `nowMs`: dışarıdan (test edilebilir). */
export function timeAgo(epochSeconds, nowMs) {
  if (!Number.isFinite(epochSeconds)) return t('updates.when_never');
  const diff = Math.max(0, Math.floor((nowMs - epochSeconds * 1000) / 1000));
  if (diff < 60) return t('updates.when_now');
  if (diff < 3600) return t('updates.when_minutes', { n: Math.floor(diff / 60) });
  if (diff < 86400) return t('updates.when_hours', { n: Math.floor(diff / 3600) });
  return t('updates.when_days', { n: Math.floor(diff / 86400) });
}

/** Saniye (epoch) → yerel "14:32". */
export function clockTime(epochSeconds) {
  if (!Number.isFinite(epochSeconds)) return '';
  const date = new Date(epochSeconds * 1000);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const installKindLabel = (kind) =>
  ({ dmg: 'macOS (.dmg)', appimage: 'AppImage', deb: '.deb', rpm: '.rpm', msi: t('updates.kind_msi'), portable: t('updates.kind_portable'), dev: t('updates.kind_dev') })[kind] || '';

// ── hata metinleri (arka uç github.py'deki kodlar) ───────────────────────────────────────────────────────────────────────

const ERROR_COPY = {
  offline: { tone: 'warning', title: 'err_offline_title', hint: 'err_offline_hint' },
  unreachable: { tone: 'warning', title: 'err_unreachable_title', hint: 'err_unreachable_hint' },
  timeout: { tone: 'warning', title: 'err_timeout_title', hint: 'err_timeout_hint' },
  tls: { tone: 'danger', title: 'err_tls_title', hint: 'err_tls_hint' },
  proxy_auth: { tone: 'danger', title: 'err_proxy_auth_title', hint: 'err_proxy_auth_hint' },
  rate_limited: { tone: 'warning', title: 'err_rate_limited_title', hint: 'err_rate_limited_hint' },
  server_error: { tone: 'warning', title: 'err_server_title', hint: 'err_server_hint' },
  not_found: { tone: 'danger', title: 'err_not_found_title', hint: 'err_not_found_hint' },
  bad_response: { tone: 'danger', title: 'err_bad_response_title', hint: 'err_bad_response_hint' },
  unexpected: { tone: 'danger', title: 'err_unexpected_title', hint: 'err_unexpected_hint' },
  disabled_by_policy: { tone: 'neutral', title: 'hero_policy_title', hint: 'hero_policy_detail' },
};
export const ERROR_CODES = Object.freeze(Object.keys(ERROR_COPY));

/**
 * Bir arka uç hatasının ekran karşılığı. Bilinmeyen kod "unexpected" gibi söylenir (ekran asla boş/İngilizce kod göstermez).
 * `autoRetry`: bağlantı gelince kendiliğinden yeniden denenecek mi (yalnız çevrimdışı/ulaşılamıyor). `detail`: kopyalanabilir ham metin.
 */
export function errorCopy(error, { nowMs = Date.now() } = {}) {
  if (!error) return null;
  const known = ERROR_COPY[error.code] || ERROR_COPY.unexpected;
  const retryAt = Number.isFinite(error.retry_at) ? error.retry_at : null;
  const when = retryAt && retryAt * 1000 > nowMs ? clockTime(retryAt) : t('updates.err_rate_limited_soon');
  return {
    code: ERROR_COPY[error.code] ? error.code : 'unexpected',
    tone: known.tone,
    title: t(`updates.${known.title}`),
    hint: t(`updates.${known.hint}`, { when }),
    detail: error.detail || '',
    retryable: error.code !== 'disabled_by_policy',
    autoRetry: error.code === 'offline' || error.code === 'unreachable',
    retryAt,
  };
}

// ── ekranın ana kartı ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Başlıkta/ikonda "yeni sürüm var" noktası: yeni sürüm var ve kullanıcı atlamadı. */
export const hasUpdateBadge = (snap) => Boolean(snap && snap.status === 'available' && snap.latest && !snap.latest_skipped);

/**
 * @returns {{id: string, tone: 'neutral'|'success'|'primary'|'warning'|'danger', title: string, detail: string,
 *            actions: string[], primary: string|null, banner: object|null, checking: boolean}}
 *  actions: check | retry | open_download | open_release | skip | unskip
 */
export function heroModel(snap, { nowMs = Date.now(), checking = false } = {}) {
  if (!snap) {
    return { id: 'loading', tone: 'neutral', title: t('updates.hero_checking_title'), detail: '', actions: [], primary: null, banner: null, checking: true };
  }
  const busy = checking || snap.phase === 'checking';
  const error = errorCopy(snap.error, { nowMs });
  const ago = timeAgo(snap.last_checked_at, nowMs);

  if (snap.policy_disabled) {
    return { id: 'policy', tone: 'neutral', title: t('updates.hero_policy_title'), detail: t('updates.hero_policy_detail'), actions: [], primary: null, banner: null, checking: false };
  }
  if (snap.status === 'unknown') {
    if (busy) {
      return { id: 'checking', tone: 'neutral', title: t('updates.hero_checking_title'), detail: t('updates.hero_checking_detail'), actions: [], primary: null, banner: null, checking: true };
    }
    if (error) {
      return { id: 'error', tone: error.tone, title: error.title, detail: error.hint, actions: ['retry', 'open_release'], primary: 'retry', banner: null, error, checking: false };
    }
    return { id: 'unknown', tone: 'neutral', title: t('updates.hero_unknown_title'), detail: t('updates.hero_unknown_detail'), actions: ['check'], primary: 'check', banner: null, checking: false };
  }

  // Son bilinen bir sonuç var: hata onu SİLMEZ, üstte bir şerit olarak eklenir.
  const banner = error;
  if (snap.status === 'available' && snap.latest) {
    const latest = snap.latest;
    if (snap.latest_skipped) {
      return {
        id: 'skipped', tone: 'neutral', title: t('updates.hero_skipped_title', { version: latest.version }), detail: t('updates.hero_skipped_detail'),
        actions: ['unskip', 'check'], primary: 'unskip', banner, checking: busy,
      };
    }
    const date = formatDate(latest.published_at);
    const size = formatBytes(latest.size);
    const detail = size
      ? t('updates.hero_available_detail_size', { date, size, current: snap.current })
      : t('updates.hero_available_detail', { date, current: snap.current });
    return {
      id: 'available', tone: 'primary',
      title: t(latest.security ? 'updates.hero_available_title_security' : 'updates.hero_available_title', { version: latest.version }),
      detail: date ? detail : t('updates.hero_available_detail_nodate', { current: snap.current }),
      actions: ['open_download', 'skip', 'check'], primary: 'open_download', banner, checking: busy,
    };
  }
  return {
    id: 'uptodate', tone: 'success', title: t('updates.hero_uptodate_title'),
    detail: t(snap.auto_check ? 'updates.hero_uptodate_detail' : 'updates.hero_uptodate_detail_off', { version: snap.current, when: ago }),
    actions: ['check'], primary: 'check', banner, checking: busy,
  };
}

/** Tek bir sürüm notunun üstündeki küçük rozetler. */
export function releaseBadges(release) {
  const out = [];
  if (release?.security) out.push({ id: 'security', tone: 'danger', label: t('updates.notes_security') });
  if (release?.prerelease) out.push({ id: 'prerelease', tone: 'muted', label: t('updates.notes_prerelease') });
  return out;
}

/** Notlar listesi: yeni sürüm(ler) varsa onlar (en yeni üstte), yoksa kurulu sürümün notu. */
export function notesFor(snap) {
  if (!snap) return { heading: '', releases: [] };
  if (snap.status === 'available' && snap.newer?.length) {
    return { heading: t('updates.notes_title'), releases: snap.newer };
  }
  return { heading: t('updates.notes_title_current'), releases: snap.current_release ? [snap.current_release] : [] };
}
