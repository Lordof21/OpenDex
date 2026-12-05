// "5555 ile Wi-Fi'ye geçmek güvenli mi?" — backend'in ağ incelemesinin (GET /api/pairing/network-assessment) arayüz tarafı: neyin
// gösterileceği. Metin backend'den gelmez: backend sebep KODLARI verir, burada
// t() ile cümleye çevrilir (docs/CEVIRI_MEMORY.md).
import { t } from '../../i18n/index.js';

/** Ağ okunamadığında (istek hata verdi / süre doldu): hiçbir zaman "güvenli" sayılmaz, dürüstçe "incelenemedi" denir. */
export const UNMEASURED = Object.freeze({
  level: 'caution', host: 'unknown', ssid: null, others: null, reasons: ['unmeasured'], pairing_supported: null, fingerprint: null,
});

const has = (assessment, reason) => Boolean(assessment?.reasons?.includes(reason));

/**
 * Adres 5555 (ya da kullanıcının ayarladığı) kapı mı: düz `adb tcpip` bağlantısı, şifresiz. Android 11+ eşleştirme koduyla bağlanan
 * oturum (TLS, rastgele kapı) bu değildir. `configured`: Cihaz Merkezi'nde seçili 5555 kapısı.
 */
export const isPlainTcpPort = (port, configured = '5555') => {
  const p = String(port ?? '').trim();
  return p !== '' && (p === '5555' || p === String(configured));
};

// ── Karar kuralları ──────────────────────────────────────────────────────────────────────────────────────────────────────
// 5555 ile bağlanılırken pencere HER seferinde çıkar (kendi ağında da, daha önce devam edilmiş ağda da): "bu ağı bir daha sorma" yok.
// Güvenlik tercihi: kullanıcı şifresiz kapıyı her açtığında bunu bilsin.

export const isSafe = (assessment) => assessment?.level === 'safe';

// ── Pencerenin içeriği ───────────────────────────────────────────────────────────────────────────────────────────────────
export function titleKey(assessment) {
  if (assessment?.level === 'safe') return 'wifisafety.title_safe';
  if (assessment?.level === 'danger') return 'wifisafety.title_danger';
  return has(assessment, 'unmeasured') && assessment?.others == null ? 'wifisafety.title_unmeasured' : 'wifisafety.title_caution';
}

/**
 * "Ağda gördüklerimiz": ikon + cümle + ton. Ton yalnız renk değildir — her satırın metni durumu zaten söyler.
 * icon: network | host | people | public | open | crowded · tone: ok | warn | bad | muted
 */
export function evidenceRows(assessment) {
  const rows = [];
  rows.push({
    id: 'network', icon: 'network', tone: 'muted',
    text: assessment?.ssid ? t('wifisafety.ev_network', { name: assessment.ssid }) : t('wifisafety.ev_network_unknown'),
  });
  const host = assessment?.host || 'unknown';
  rows.push({
    id: 'host', icon: 'host', tone: host === 'router' ? 'warn' : host === 'unknown' ? 'muted' : 'ok',
    text: t(`wifisafety.ev_host_${['phone', 'pc', 'router'].includes(host) ? host : 'unknown'}`),
  });
  const others = assessment?.others;
  rows.push(
    others == null
      ? { id: 'others', icon: 'people', tone: 'muted', text: t('wifisafety.ev_others_unknown') }
      : others === 0
        ? { id: 'others', icon: 'people', tone: 'ok', text: t('wifisafety.ev_others_none') }
        : { id: 'others', icon: 'people', tone: has(assessment, 'crowded') ? 'bad' : 'warn', text: t('wifisafety.ev_others_some', { count: others }) },
  );
  if (has(assessment, 'public_profile')) rows.push({ id: 'public', icon: 'public', tone: 'bad', text: t('wifisafety.ev_public') });
  if (has(assessment, 'open_wifi')) rows.push({ id: 'open', icon: 'open', tone: 'bad', text: t('wifisafety.ev_open_wifi') });
  if (has(assessment, 'crowded')) rows.push({ id: 'crowded', icon: 'crowded', tone: 'bad', text: t('wifisafety.ev_crowded') });
  return rows;
}

/** Eşleştirme kodu yalnız Android 11+'ta var; sürüm bilinmiyorsa (null) denemeye izin verilir. */
export const pairingAvailable = (assessment) => assessment?.pairing_supported !== false;
