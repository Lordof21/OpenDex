/** Resolution modes: fixed, custom (`custom_<w>x<h>`), dynamic-fit and phone scale. */
import { MAX_DPI, MIN_DPI } from './density.js';

export function isFixedMode(mode) {
  return ['fixed_1080p', 'fixed_1200p', 'fixed_1440p', 'fixed_1600p', '1080p', 'tablet', '2k', '2.5k'].includes(mode)
    || customResolutionOf(mode) != null;
}

// ── "Özel boyut": a fixed stream size the USER names (a window's own resolution mode, `custom_<w>x<h>`). The mode string carries the
// size, so it travels through every place that stores or compares a mode (window overrides, streamMode) without a new field.
export const CUSTOM_RESOLUTION_MIN = 320;
export const CUSTOM_RESOLUTION_MAX = 8192;
const CUSTOM_MODE_RE = /^custom_(\d{3,4})x(\d{3,4})$/;

/** `custom_600x700` → { w: 600, h: 700 }; anything else (or a size out of range) → null. */
export function customResolutionOf(mode) {
  const m = typeof mode === 'string' ? CUSTOM_MODE_RE.exec(mode) : null;
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  const ok = (n) => n >= CUSTOM_RESOLUTION_MIN && n <= CUSTOM_RESOLUTION_MAX && n % 2 === 0;
  return ok(w) && ok(h) ? { w, h } : null;
}

/**
 * The mode string of a size, made even (the encoder aligns to 2 px). null: not a number, or a side outside
 * CUSTOM_RESOLUTION_MIN..MAX — never silently clamped: the user is told (customSizeIssue) instead of getting another size.
 */
export function customModeOf(w, h) {
  const fix = (n) => {
    if (n === '' || n == null) return null;
    const v = Math.round(Number(n));
    return Number.isFinite(v) && v > 0 ? v - (v % 2) : null;
  };
  const cw = fix(w);
  const ch = fix(h);
  const inRange = (n) => n >= CUSTOM_RESOLUTION_MIN && n <= CUSTOM_RESOLUTION_MAX;
  return cw && ch && inRange(cw) && inRange(ch) ? `custom_${cw}x${ch}` : null;
}

/** What is wrong with a typed size: 'range' (a side outside the allowed range), or null (empty / fine). */
export function customSizeIssue(w, h) {
  const filled = (n) => n !== '' && n != null && Number(n) > 0;
  if (!filled(w) || !filled(h)) return null;
  return customModeOf(w, h) ? null : 'range';
}

export const FIXED_MODE_DEFAULT_DPI = {
  fixed_1080p: 240,
  '1080p': 240,
  fixed_1200p: 200,
  tablet: 200,
  fixed_1440p: 210,
  '2k': 210,
  fixed_1600p: 180,
  '2.5k': 180,
};

export function isDynamicFitMode(mode) {
  return mode === 'dynamic_fit' || mode === 'dynamic_fix';
}

// ── "Telefon ölçeği": the virtual display's LONG side is always as many dp as the phone's own
// long side, so apps keep their phone layout; enlarging the window zooms, squaring it tips into tablet layout.
let phoneMetrics = null; // { phone_width, phone_height, phone_density } — fed from the device profile

export function setPhoneMetrics(profile) {
  phoneMetrics =
    Number(profile?.phone_density) > 0 && Number(profile?.phone_width) > 0 && Number(profile?.phone_height) > 0
      ? { phone_width: profile.phone_width, phone_height: profile.phone_height, phone_density: profile.phone_density }
      : null;
}

export function hasPhoneMetrics() {
  return phoneMetrics !== null;
}

export function isPhoneScaleMode(mode) {
  return mode === 'phone_scale';
}

/** DPI that maps the stream's long side onto the phone's long side (in dp). 0 → no phone metrics (caller falls back). */
export function phoneScaleDpi(targetW, targetH, phone = phoneMetrics) {
  if (!phone) return 0;
  const phoneLong = Math.max(phone.phone_width, phone.phone_height);
  const dpi = Math.round((phone.phone_density * Math.max(targetW, targetH)) / phoneLong);
  return Math.max(MIN_DPI, Math.min(MAX_DPI, dpi));
}

/**
 * "Telefon ölçeği", birebir: the virtual display IS the phone's screen (its size and density), and the window only zooms the
 * picture — enlarging it never resizes the stream, so an app looks and behaves as on the phone and moving it back changes
 * nothing. Null when this window is not in that mode (or the phone's metrics are unknown).
 */
export function phoneStreamSize(mode, { customDpi = 0, targetDp = 0, phoneScale = false } = {}, phone = phoneMetrics) {
  if (!phone || !(phoneScale || (isPhoneScaleMode(mode) && !(Number(targetDp) > 0)))) return null;
  const w = Math.min(phone.phone_width, phone.phone_height);
  const h = Math.max(phone.phone_width, phone.phone_height);
  // The phone's own density as it is (often above the sizes offered for a PC window): anything else is not the phone's layout.
  const dpi = Number(customDpi) > 0 ? Number(customDpi) : Math.round(phone.phone_density);
  return { w: w - (w % 2), h: h - (h % 2), dpi, exact: true };
}

/**
 * A resized window box held to the picture's shape (`ratio` = width / height of the stream; `chrome` = what of the box is not
 * picture). The edge being dragged leads; the opposite edge stays where it is.
 */
export function lockToPicture(geo, edgeId, start, chrome, ratio, min = { w: 200, h: 200 }) {
  if (!(ratio > 0)) return geo;
  const horizontal = edgeId.includes('e') || edgeId.includes('w');
  const vertical = edgeId.includes('n') || edgeId.includes('s');
  const widthLeads = horizontal && (!vertical || Math.abs(geo.w - start.w) >= Math.abs(geo.h - start.h));
  let { w, h } = geo;
  if (widthLeads) h = Math.round((w - chrome.dw) / ratio + chrome.dh);
  else w = Math.round((h - chrome.dh) * ratio + chrome.dw);
  if (h < min.h) { h = min.h; w = Math.round((h - chrome.dh) * ratio + chrome.dw); }
  if (w < min.w) { w = min.w; h = Math.round((w - chrome.dw) / ratio + chrome.dh); }
  const out = { ...geo, w, h };
  if (edgeId.includes('w') && start.x !== undefined) out.x = start.x + start.w - w;
  if (edgeId.includes('n') && start.y !== undefined) out.y = Math.max(0, start.y + start.h - h);
  return out;
}
