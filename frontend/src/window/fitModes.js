import { t } from '../i18n/index.js';
// Görüntü ölçeği — TEK sözlük. Hub, DeX Ayarları, Ayarlar ve VideoCanvas AYNI tabloyu kullanır.
//
// Eskiden her yerin kendi sözlüğü vardı ve aynı ad başka işler yapıyordu.

export const FIT_MODES = {
  fit: { label: t('common.sigdir'), css: 'object-contain' },
  fill: { label: t('window.uzat_doldur'), css: 'object-fill' },
  cover: { label: t('window.kirp_kapla'), css: 'object-cover' },
  auto: { label: t('window.otomatik_genel_ayar'), css: null },
};

// Hub'daki döngü sırası: tablo sırasıyla birebir.
export const FIT_CYCLE = ['auto', 'fit', 'fill', 'cover'];

// Genel ayar (backend `video_fit_mode`) yalnızca bu üç modu bilir.
export const GLOBAL_FIT_CHOICES = ['fit', 'fill', 'cover'];
export const BACKEND_FIT = { fit: 'contain', fill: 'fill', cover: 'cover' };
const FROM_BACKEND = { contain: 'fit', fill: 'fill', cover: 'cover' };

// Eski kalıcı değerler (localStorage `opendex_app_geometries`) yeni anahtarlara taşınır. Kaldırılan yakınlaştırmalar
// (1.25×, 1.5×) kırparak kaplıyordu: en yakını "Kırp".
const LEGACY_KEYS = { contain: 'fit', zoom: 'cover', zoom_150: 'cover', zoom125: 'cover', zoom150: 'cover' };

/** Bilinmeyen/eski değeri tablodaki bir anahtara çevirir (varsayılan: auto). */
export function normalizeFitMode(raw) {
  if (raw && Object.prototype.hasOwnProperty.call(FIT_MODES, raw)) return raw;
  return LEGACY_KEYS[raw] ?? 'auto';
}

/** Backend `video_fit_mode` (contain|fill|cover) → tablo anahtarı (fit|fill|cover). */
export function globalFitFromBackend(value) {
  return FROM_BACKEND[value] ?? 'fit';
}

/** Pencere modunu (auto → genel ayar) somut bir moda çözer: `{ key, label, css }`. */
export function resolveFit(windowMode, backendGlobal) {
  const own = normalizeFitMode(windowMode);
  const key = own === 'auto' ? globalFitFromBackend(backendGlobal) : own;
  return { key, ...FIT_MODES[key] };
}

/** Hub etiketi: `auto` çözülmüş modu parantezle gösterir → "Otomatik (Sığdır)". */
export function fitLabel(windowMode, backendGlobal) {
  const own = normalizeFitMode(windowMode);
  if (own !== 'auto') return FIT_MODES[own].label;
  return t('window.otomatik_parantez', { value: resolveFit('auto', backendGlobal).label });
}

/** Hub döngüsü: bir sonraki mod. */
export function nextFitMode(windowMode) {
  const idx = FIT_CYCLE.indexOf(normalizeFitMode(windowMode));
  return FIT_CYCLE[(idx + 1) % FIT_CYCLE.length];
}
