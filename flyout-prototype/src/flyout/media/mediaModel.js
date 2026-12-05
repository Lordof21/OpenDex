// Medya kuralları (React bilmez). titleScale / skipPercent / shortcutFor / glif yolları DeX Medya Merkezi'nin
// frontend/src/taskbar/media-center/mediaCenterModel.js dosyasıyla BİREBİR; üründe oradan içe aktarılır.

/** Şarkı adı uzunluğuna göre afiş boyu: lg ≤ 16 · md ≤ 28 · sm daha uzun (kod noktası sayısı). */
export function titleScale(title) {
  const length = [...String(title || '').trim()].length;
  if (length <= 16) return 'lg';
  if (length <= 28) return 'md';
  return 'sm';
}

export const STATUS_LABEL = { playing: 'Çalıyor', paused: 'Duraklatıldı', buffering: 'Yükleniyor' };

export function playbackStatus(session) {
  if (session?.buffering) return 'buffering';
  return session?.playing ? 'playing' : 'paused';
}

/** Oturumun ŞU ANKİ konumu: son bilinen konum + (çalıyorsa) o andan beri geçen süre; süreyle sınırlı. */
export function positionOf(session, now) {
  if (!session) return 0;
  const elapsed = session.playing ? Math.max(0, now - session.updatedAt) : 0;
  return Math.min(session.durationMs, session.positionMs + elapsed);
}

export function percentOf(session, now) {
  if (!session?.durationMs) return 0;
  return (positionOf(session, now) / session.durationMs) * 100;
}

/** ∓10 sn gibi göreli atlamanın yüzde karşılığı (0–100). Süre bilinmiyorsa null. */
export function skipPercent(positionMs, durationMs, deltaMs) {
  if (!(durationMs > 0)) return null;
  const target = Math.min(durationMs, Math.max(0, (positionMs || 0) + deltaMs));
  return (target / durationMs) * 100;
}

/** 0:42 · 3:18 · 1:02:05 */
export function formatTime(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Sahnede hangi oturum: seçilen; yoksa çalan ilk; o da yoksa ilk. */
export function stageSession(sessions, activeId) {
  return sessions.find((s) => s.id === activeId) ?? sessions.find((s) => s.playing) ?? sessions[0] ?? null;
}

// Klavye (YouTube alışkanlığı): K/Boşluk oynat-duraklat, J/L ∓10 sn, N/P sonraki/önceki.
const LETTER_ACTIONS = { k: 'toggle', j: 'back', l: 'forward', n: 'next', p: 'prev' };
const TYPING_ROLES = new Set(['slider', 'textbox', 'searchbox', 'combobox', 'spinbutton']);

export function shortcutFor(event) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return null;
  const target = event.target;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return null;
  if (TYPING_ROLES.has(target?.getAttribute?.('role'))) return null;
  if (event.key === ' ') return tag === 'BUTTON' ? null : 'toggle';
  return LETTER_ACTIONS[String(event.key || '').toLowerCase()] || null;
}

// Oynat ⇄ Duraklat glifi: iki yol da iki dörtgen, komut sayıları eşit → CSS `d` geçişi üçgeni iki çubuğa dönüştürür.
export const GLYPH_PLAY = 'M8.5 5L14 8.5L14 15.5L8.5 19Z M14 8.5L19.5 12L19.5 12L14 15.5Z';
export const GLYPH_PAUSE = 'M6.5 5L10.5 5L10.5 19L6.5 19Z M13.5 5L17.5 5L17.5 19L13.5 19Z';

/** Ses yolu adları (flyout dili: DeX yerine "Bilgisayar"). */
export const ROUTES = {
  phone: { short: 'Telefonda', long: 'Ses telefonda' },
  pc: { short: 'Bilgisayarda', long: 'Ses bilgisayarda' },
  both: { short: 'İkisinde', long: 'Ses ikisinde' },
};

/** Kapak renginden vurgu (DeX'te kapağın piksellerinden hesaplanır; prototipte kapak tonu `hue` ile gelir). */
export const accentOf = (hue, dark) => (dark ? `oklch(0.76 0.12 ${hue})` : `oklch(0.52 0.13 ${hue})`);
