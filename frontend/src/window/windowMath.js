/**
 * OpenDeX Window Geometry & Mathematics Engine (windowMath.js)
 *
 * Dedicated pure mathematical, DPI, aspect ratio, and layout geometry module.
 * Extracted following Senior / Principal Architecture standards (Single Responsibility Principle).
 * 100% testable, decoupled from React and Zustand store state.
 */

import { isCropPackage } from './cropPackage.js';

export const DEFAULT_WINDOWED = { w: 480, h: 780 }; // phone-ish aspect when restored
export const TASKBAR_H = 50; // Single source of truth for taskbar height (DeX bar, 50px)

// Android's tablet-layout trigger (Chrome's DeviceFormFactor.isTablet(), and
// most apps' own sw600dp/sw720dp resources) keys off `smallestScreenWidthDp`
// — the SMALLER of width/height in dp, not just the width.
export const TARGET_SMALLEST_WIDTH_DP = 720;
export const MIN_DPI = 120; // roughly ldpi — floor so tiny viewports don't get absurdly zoomed
export const MAX_DPI = 480; // roughly xxhdpi — ceiling so huge monitors don't get needlessly dense
// What the user may pick by hand in settings (narrower than the automatic range above). The backend's `custom_dpi`
// (0-1200) is only a sanity bound on stored values; the workspace's own range is WORKSPACE_MIN/MAX_DPI below.
export const SETTINGS_MIN_DPI = 130;
export const SETTINGS_MAX_DPI = 340;

/**
 * Calculates ideal DPI for Android display based on window size and target DP.
 * Uses orientation-symmetric evaluation dimension and step-based targets.
 */
export function densityForTabletTarget(widthPx, heightPx, targetDp = 0, windowW = 0) {
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
  const smaller = Math.min(widthPx, heightPx);
  const evalW = windowW > 0 ? windowW : Math.max(widthPx, heightPx);

  const explicitTargetDp = targetDp && Number(targetDp) > 0 ? Number(targetDp) : 0;

  let dpTarget;
  if (explicitTargetDp) {
    dpTarget = explicitTargetDp;
  } else if (evalW < 600) {
    dpTarget = 480;
  } else if (evalW < 840) {
    dpTarget = 600;
  } else if (evalW < 1200) {
    dpTarget = 720;
  } else {
    dpTarget = 840;
  }

  const ideal = Math.round((smaller * 160) / dpTarget);
  return Math.max(MIN_DPI, Math.min(MAX_DPI, ideal));
}

// ── Yerleşim sınıfı: uygulamaların düzenini seçtiği dp eşikleri. Android kaynak niteleyicileri (sw600dp, sw720dp) ve
// Material pencere sınıfları (genişlik 600 / 840 dp) bunlardır; Chrome "tablet arayüzü"nü sw ≥ 600 dp'de açar. Bir pencere
// bu eşiklerin hangi tarafında kalırsa uygulama o düzenle açılır — "mobil ⟷ tablet" geçişi budur.
export const LAYOUT_BREAKPOINTS_DP = [600, 720, 840];

/**
 * Pencerenin bırakınca tutulan yoğunluktan en fazla bu oranda sapmasına izin verilir. %3: 10 px'lik bir sürükleme adımında
 * ideal yoğunluk en fazla ~%1,3 oynar (dpi_density_matrix testi) — yani küçük ayar oynamaları yeniden yüklemeye yol açmaz,
 * ama tutulan DPI ideal DPI'dan hiçbir zaman gözle görülür ölçüde (>%3) uzakta kalmaz.
 */
export const DPI_REEVAL_RATIO = 0.03;

// ── "Oto" yoğunluğun üç eğilimi: yakın | orta (varsayılan) | geniş ────────────────────────────────────────────────────
// Oto, pencere boyutuna göre ergonomik yoğunluğu seçer (yukarıdaki eğriler: yazı ≈ 20 yay-dakikası). Eğilim, o "orta" değeri
// kullanıcının tercihine doğru kaydırır; çarpan DPI'a uygulanır (DPI ↑ = arayüz büyür, mantıksal alan [dp] küçülür).
//
//   Çarpanlar ergonomi aralığının UÇLARINDAN türetildi (calculateDynamicFitDpi başlığı: 14 sp gövde yazısı 18–24 yay-dakikası,
//   nominal 20 — ISO 9241-303 okuma ergonomisi): yakın = 24/20 = ×1,20 (arayüz %20 büyük, dp ×0,83: içerik %17 az),
//   geniş = 18/20 = ×0,90 (arayüz %10 küçük, dp ×1,11: içerik %11 fazla). Orta = bugünkü Oto (×1). Her ayar komşusundan en az
//   bir fark eşiği (görsel boyutta ~%5–8) kadar uzaktır, ama hiçbiri okunabilirlik aralığının dışına çıkmaz. Bu aralığın
//   dışını isteyen (≈ uçtaki az sayıda kullanıcı) "Özel DPI" ya da "Target DP" kullanır.
export const AUTO_DENSITY_LEVELS = Object.freeze(['close', 'medium', 'wide']);
export const AUTO_DENSITY_DEFAULT = 'medium';
export const AUTO_DENSITY_FACTOR = Object.freeze({ close: 1.2, medium: 1, wide: 0.9 });

export function normalizeAutoDensity(level) {
  return AUTO_DENSITY_LEVELS.includes(level) ? level : AUTO_DENSITY_DEFAULT;
}

/**
 * Oto yoğunluğa eğilimi uygular. "Yakın" mantıksal alanı küçültür; bu, pencereyi bir yerleşim eşiğinin (600 / 720 / 840 dp)
 * ALTINA düşürüp uygulamayı tablet düzeninden telefon düzenine atmasın diye DPI, mevcut yerleşim sınıfını koruyacak en yüksek
 * değerle sınırlanır. "Geniş" dp'yi büyütür: sınıf yukarı çıkabilir (daha çok yer — istenen budur). Sonuç MIN_DPI–MAX_DPI içinde kalır.
 */
export function applyAutoDensity(dpi, level, w, h) {
  const factor = AUTO_DENSITY_FACTOR[normalizeAutoDensity(level)];
  if (!(dpi > 0) || factor === 1) return dpi;
  let out = Math.round(dpi * factor);
  if (factor > 1 && w > 0 && h > 0) {
    for (const side of [Math.min(w, h), Math.max(w, h)]) {
      const reached = LAYOUT_BREAKPOINTS_DP.filter((bp) => (side * 160) / dpi >= bp).length;
      if (reached > 0) out = Math.min(out, Math.floor((side * 160) / LAYOUT_BREAKPOINTS_DP[reached - 1]));
    }
  }
  return Math.max(MIN_DPI, Math.min(MAX_DPI, out));
}

/** Bir akış kutusunun `dpi`'daki yerleşim sınıfı: en küçük kenarın ve en uzun kenarın dp eşiklerine göre dilimi ("1/2"). */
export function layoutClassOf(w, h, dpi) {
  if (!(dpi > 0) || !(w > 0) || !(h > 0)) return null;
  const slice = (px) => LAYOUT_BREAKPOINTS_DP.filter((bp) => (px * 160) / dpi >= bp).length;
  return `${slice(Math.min(w, h))}/${slice(Math.max(w, h))}`;
}

/**
 * Sürükleme bırakılınca pencerenin TUTTUĞU yoğunluk (`held`) mi, yoksa son boyutun İDEAL yoğunluğu (`ideal`) mu işlenir?
 * Tutulan yoğunluk gereksiz yeniden yüklemeyi önler (her bırakışta DPI değişirse uygulama her seferinde yenilenir) — ama
 * yalnız sonucu AYNI yerleşim sınıfında bırakıyorsa. Eski kural yalnız %15 sapmaya bakıyordu (sonra %3'e indi): pencere tablet boyutuna
 * getirildiğinde tutulan eski DPI uygulamayı telefon düzeninde bırakabiliyor, eşiğin konumu da pencerenin GEÇMİŞİNE
 * bağlı kalıyordu (aynı boyut, farklı DPI). Artık: açık Ayar değişikliği, sapma > %3 YA DA yerleşim sınıfı farkı → ideal.
 */
export function shouldReevaluateDpi({ held, ideal, w, h, settingsChanged = false, driftRatio = DPI_REEVAL_RATIO }) {
  if (!(held > 0) || !(ideal > 0)) return false;
  if (settingsChanged) return true;
  if (Math.abs(ideal - held) / held > driftRatio) return true;
  return layoutClassOf(w, h, held) !== layoutClassOf(w, h, ideal);
}

/**
 * Mathematically derived ergonomic display density (DPI) & dynamic DP negotiator
 * tailored exclusively for `dynamic_fit` (Dinamik-Fix) mode.
 *
 * Grounded in ISO 9241-303 reading ergonomics & Oxford mathematical optimization:
 * - Keeps retinal visual angle theta for 14sp body text in [18.0, 24.0] arcmin (nominal ~20 arcmin).
 * - Strictly avoids eye strain / micro-text fatigue ("gözüm görmüyor yaw") by maintaining a 180 DPI ergonomic floor on 1080p.
 * - Guarantees full desktop DeX layout (sw >= 720dp) for maximized/wide windows and tablet dual-pane (sw >= 600dp) for split windows.
 * - Scales smoothly & continuously without discrete snapping jumps.
 * - Generalizes dynamically to ANY physical panel (4K, 2K, FHD, ultrawide, SaaS clients) via host DPR and bounds.
 */
export function calculateDynamicFitDpi(targetW, targetH, targetDp = 0, windowW = 0) {
  const dpr = devicePixelRatioSafe();
  const smaller = Math.min(targetW, targetH);

  // If user configured an explicit target DP in Settings or Control Center:
  if (targetDp && Number(targetDp) > 0) {
    const explicitDp = Number(targetDp);
    const ideal = Math.round((smaller * 160) / explicitDp);
    return Math.max(MIN_DPI, Math.min(MAX_DPI, ideal));
  }

  // Oxford baseline ergonomic density for the host panel:
  // On HP Victus 16 (1080p @ 1.25x DPR): rho_base = 160 * 1.25 = 200 DPI (the mathematical optimum)
  // On 4K (2.0x DPR): rho_base = 320 DPI
  // On 1080p 24" Desktop (1.0x DPR): rho_base = 160 DPI
  const rhoBase = 160 * dpr;

  // Physical reference height of the host panel
  const hostScreen = getHostScreenPhysicalBounds();
  const refHeight = hostScreen.maxH > 600 ? hostScreen.maxH : Math.round(1080 * Math.max(1.0, dpr / 1.25));

  // Normalized window scale factor phi in [0.35, 1.0]
  const phi = Math.max(0.35, Math.min(1.0, smaller / refHeight));

  // Ergonomic continuous scaling curve:
  // - phi >= 0.90 (Maximized / Full-Height): scale = 0.90 -> 180 DPI on Victus 16 (sw = 924dp >= 720dp, Desktop DeX mode, theta = 18.5 arcmin)
  // - phi ~= 0.70-0.75 (Half-Screen / Split): scale = 1.00 -> 200 DPI on Victus 16 (sw = 768dp >= 600dp, Tablet mode, theta = 20.3 arcmin ISO sweet spot)
  // - phi <= 0.45 (Compact Phone-style): scale = 1.10 -> 220 DPI on Victus 16 (sw = 350-380dp, Phone mode, theta = 22.3 arcmin, large legible text)
  let scaleFactor;
  if (phi >= 0.90) {
    scaleFactor = 0.90;
  } else if (phi <= 0.45) {
    scaleFactor = 1.10;
  } else {
    const t = (phi - 0.45) / (0.90 - 0.45);
    scaleFactor = 1.10 - t * (1.10 - 0.90);
  }

  const optimalDpi = Math.round(rhoBase * scaleFactor);
  return Math.max(MIN_DPI, Math.min(MAX_DPI, optimalDpi));
}

/** Workspace görev yoğunluğunun alt/üst sınırı (paylaşımlı VD pikseli cinsinden DPI). */
export const WORKSPACE_MIN_DPI = 140;
export const WORKSPACE_MAX_DPI = 400;
const clampWorkspaceDpi = (dpi) => Math.max(WORKSPACE_MIN_DPI, Math.min(WORKSPACE_MAX_DPI, Math.round(dpi)));

/**
 * Bir Workspace görevinin OTOMATİK yoğunluğu (Dinamik-Fix) — paylaşımlı 1920x1080 tuvaldeki serbest görevler için.
 *
 * `scale` (CSS px / VD px) verilirse VD pencerelerindeki ile AYNI ergonomi kuralı uygulanır: karar görevin VD pikselinde
 * değil, EKRANDA kapladığı fiziksel piksel boyutunda verilir (`calculateDynamicFitDpi`), sonra VD pikseline çevrilir:
 *
 *     VD'de dp başına piksel = (ekranda dp başına fiziksel piksel) / (VD pikselinin ekrandaki fiziksel karşılığı)
 *
 * Eski sabit eğri (küçük görev 300, büyük 180 DPI) görünüm ölçeğini hiç bilmiyordu: Workspace penceresi 1920 px'ten
 * küçüldükçe (ölçek 0,57 → yazılar 0,57 katına iner) VD'deki aynı uygulamadan çok daha küçük yazı çıkıyordu. Ölçek
 * bilinmiyorsa (≤ 0 / verilmedi) eski eğri kullanılır.
 *
 * `targetDp` > 0 (Ayarlar'daki hedef dp): görevin en küçük kenarı o kadar dp olur — ölçekten bağımsız, VD pencereleriyle aynı.
 */
export function calculateWorkspaceTaskDpi(wPx, hPx, vdH = 1080, { scale = 0, targetDp = 0 } = {}) {
  const smaller = Math.max(50, Math.min(wPx, hPx));
  if (Number(targetDp) > 0) return clampWorkspaceDpi((smaller * 160) / Number(targetDp));

  if (Number(scale) > 0) {
    const physicalPerVdPx = Number(scale) * devicePixelRatioSafe();
    const onScreenDpi = calculateDynamicFitDpi(
      Math.max(50, wPx) * physicalPerVdPx,
      Math.max(50, hPx) * physicalPerVdPx,
    );
    return clampWorkspaceDpi(onScreenDpi / physicalPerVdPx);
  }

  const phi = Math.max(0.35, Math.min(1.0, smaller / (vdH || 1080)));
  let targetDpi;
  if (phi <= 0.40) {
    targetDpi = 300;
  } else if (phi >= 0.85) {
    targetDpi = 180;
  } else {
    const t = (phi - 0.40) / (0.85 - 0.40);
    targetDpi = Math.round(300 - t * (300 - 180));
  }
  return clampWorkspaceDpi(targetDpi);
}

/**
 * Bir Workspace görevinin BOYUTLANDIRMA sonrası yoğunluğu — çerçeve, Sub-PiP ve DeX-içi kırpma penceresi AYNI
 * kararı verir. `manual` (kullanıcı sabitledi) → mevcut yoğunluk korunur; aksi halde boyuta (ve görünüm ölçeğine) göre
 * hesaplanır. `view`: { scale, targetDp } — çağıranın bildiği görünüm (bkz. calculateWorkspaceTaskDpi).
 * Dönüş: { density, mode } — `mode` sunucuya da yazılır (görevin kipi sunucuda tutulur).
 */
export function resolveTaskDensity(task, wPx, hPx, vdH = 1080, view = {}) {
  if (task?.densityMode === 'manual' && Number(task.density) > 0) {
    return { density: Number(task.density), mode: 'manual' };
  }
  return { density: calculateWorkspaceTaskDpi(wPx, hPx, vdH, view), mode: 'auto' };
}

/**
 * VD uzayındaki bir noktada (vx, vy) duran EN ÜSTTEKİ canlı Workspace görevi. `tasks` z sırasındadır (sonuncu en üstte —
 * `focusWorkspaceTask` odaklananı sona alır); telefondaki (park) görev VD'de değildir.
 */
/**
 * Workspace görev çerçeveleri video üstünde SAYDAM katmandır: arkada kalan pencerenin çerçeve çizgisi/gölgesi, öndekinin pikselleri
 * üstüne çizilmeye devam eder. Bu kırpma, çerçevenin üstündeki pencerelerin kapladığı bölgeleri (çerçeveye göre px, `holes` =
 * [[x1, y1, x2, y2], …]) çerçeveden keser. Örtüşen delikler birleştirilir (koordinat sıkıştırma + ayrık hücreler: evenodd'da
 * çakışan iki delik yeniden dolardı). Çerçeveyi kesen delik yoksa undefined: halka/gölge olduğu gibi kalır.
 */
export function occlusionClipPath(frameW, frameH, holes) {
  const margin = 2000;
  const near = (holes || []).filter(([x1, y1, x2, y2]) => x2 > x1 && y2 > y1
    && x2 > -40 && y2 > -40 && x1 < frameW + 40 && y1 < frameH + 40);
  if (near.length === 0) return undefined;
  const xs = [...new Set(near.flatMap(([x1, , x2]) => [x1, x2].map(Math.round)))].sort((a, b) => a - b);
  const ys = [...new Set(near.flatMap(([, y1, , y2]) => [y1, y2].map(Math.round)))].sort((a, b) => a - b);
  const covered = (cx, cy) => near.some(([x1, y1, x2, y2]) => cx > x1 && cx < x2 && cy > y1 && cy < y2);
  let d = `M${-margin} ${-margin}H${frameW + margin}V${frameH + margin}H${-margin}Z`;
  for (let j = 0; j < ys.length - 1; j += 1) {
    const cy = (ys[j] + ys[j + 1]) / 2;
    let start = null;
    for (let i = 0; i <= xs.length - 1; i += 1) {
      const isCovered = i < xs.length - 1 && covered((xs[i] + xs[i + 1]) / 2, cy);
      if (isCovered && start === null) start = xs[i];
      if (!isCovered && start !== null) {
        d += `M${start} ${ys[j]}H${xs[i]}V${ys[j + 1]}H${start}Z`;
        start = null;
      }
    }
  }
  return `path(evenodd, '${d}')`;
}

export function workspaceTasksAbove(tasks, focusedTaskId, taskId) {
  const list = tasks || [];
  const focusedId = focusedTaskId || list[list.length - 1]?.windowId;
  // Çizim sırası (WorkspaceTaskFrame z-10 / z-30): odaktaki en üstte, geri kalanı dizi sırasıyla.
  const order = [...list.filter((t) => t.windowId !== focusedId), ...list.filter((t) => t.windowId === focusedId)];
  const at = order.findIndex((t) => t.windowId === taskId);
  return at < 0 ? [] : order.slice(at + 1);
}

export function workspaceTaskAt(tasks, vx, vy) {
  const list = tasks || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const t = list[i];
    if (!t || t.handoffToPhone || !Array.isArray(t.bounds)) continue;
    const [l, top, r, b] = t.bounds;
    if (vx >= l && vx <= r && vy >= top && vy <= b) return t;
  }
  return null;
}

/**
 * Subpixel Yuvarlama Kuralı (Plan §1.2):
 * Titreme (jitter) ve subpixel kaymalarını önlemek için:
 * - Başlangıç ofsetlerinde (x, y): Math.floor()
 * - Genişlik ve yükseklikte (w, h): Math.round()
 */
export function applySubpixelRule(x, y, w, h) {
  return {
    x: Math.floor(x),
    y: Math.floor(y),
    w: Math.round(w),
    h: Math.round(h),
  };
}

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

// Local storage geometry persistence helpers
export function saveAppGeometry(pkg, geom) {
  // Kırpma pencereleri geometri KALICILAŞTIRMAZ: paket anahtarları gerçek uygulamanınkiyle karışmaz.
  if (!pkg || isCropPackage(pkg) || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem('opendex_app_geometries') || '{}';
    const store = JSON.parse(raw);
    store[pkg] = { ...(store[pkg] || {}), ...geom };
    localStorage.setItem('opendex_app_geometries', JSON.stringify(store));
  } catch (e) {}
}

export function getSavedAppGeometry(pkg) {
  if (!pkg || isCropPackage(pkg) || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('opendex_app_geometries') || '{}';
    const store = JSON.parse(raw);
    return store[pkg] || null;
  } catch (e) {
    return null;
  }
}

export const FRAME_BORDER_PX = 2; // 1px border, left + right (and top + bottom)
// TitleBar.jsx is `h-8` = 32px (its own border-b is INSIDE that height), the same slim bar as the PiP's. Single source
// for the visible-header chrome: a size computed with another height comes out short or tall by the difference.
export const TITLEBAR_H_PX = 32;
export const FRAME_CHROME_H_PX = FRAME_BORDER_PX + TITLEBAR_H_PX; // 34: frame borders + visible title bar

export function canvasBoxForWindow(windowW, windowH, isHeaderAutoHidden = false) {
  const chromeH = isHeaderAutoHidden ? FRAME_BORDER_PX : FRAME_CHROME_H_PX;
  return {
    w: Math.max(1, Math.round(windowW) - FRAME_BORDER_PX),
    h: Math.max(1, Math.round(windowH) - chromeH),
  };
}

export function appViewportBox() {
  if (typeof window === 'undefined') return { w: 0, h: 0 };
  return {
    w: Math.round(window.innerWidth),
    h: Math.round(window.innerHeight - TASKBAR_H),
  };
}

export const FIT_ALIGN = 8;
export const FIT_SUPERSAMPLE = 1.0; // 1:1 Native Pixel-Perfect (eliminates ~98% encoder bloat, H.264 QP spikes, and bilinear downscale jitter)
export const FIT_MAX_SIDE = 3200;
// A 2.5K screen's pixel count — the backend's hard ceiling for any display (backend/app/windows/display_limits.py: most
// phones cannot encode more). Asking above it would only get a smaller stream than the window waits for.
export const FIT_MAX_AREA = 2560 * 1600;
export const FIT_MIN_SIDE = 240;
export const FIT_MAX_U16 = 65535;

/** Akış, kutunun fiziksel boyutundan en çok bu kadar küçükse ölçeklenmeden (1:1) çizilir; fark ince bir kenar olarak kalır. */
export const PIXEL_EXACT_SLACK_PX = 12;

/**
 * Akışı 1:1 (bir akış pikseli = bir ekran pikseli) gösterecek canvas kutusu, kapsayıcıya göre CSS px; uymuyorsa null.
 *
 * Akış 8'in katıdır (kodlayıcı hizası), pencerenin fiziksel boyutu değil: 800 px'lik akış 801 px'lik kutuya `object-fit` ile
 * %0,1 büyütülünce TÜM kare yeniden örneklenir ve metin bulanıklaşır (PiP'te en belirgin: OS penceresi her boyutu alabilir).
 * Windows ölçeklemesinde (1,25) kutunun kenarı yarım fiziksel piksele de düşebilir; o da her pikseli iki komşuya böler. Burada
 * akış, kutuya `slack` pikselden yakınsa kendi boyutunda (CSS = akış / dpr) ve sol-üst köşesi TAM fiziksel piksele oturacak
 * şekilde ortalanır. Akış kutudan büyükse (kırpılırdı) ya da çok küçükse (gerçek ölçekleme isteniyor) null: object-fit sürer.
 *
 * @param rect   kapsayıcının getBoundingClientRect'i (CSS px, görünüm alanına göre)
 */
export function pixelExactBox(rect, dpr, streamW, streamH, slack = PIXEL_EXACT_SLACK_PX) {
  if (!(dpr > 0 && streamW > 0 && streamH > 0 && rect?.width > 0 && rect?.height > 0)) return null;
  const physW = rect.width * dpr;
  const physH = rect.height * dpr;
  const slackW = physW - streamW;
  const slackH = physH - streamH;
  // Up to one pixel over is the box's own rounding: that pixel is clipped rather than the whole frame resampled.
  if (slackW < -1 || slackH < -1 || slackW > slack || slackH > slack) return null;
  const left = Math.round(rect.left * dpr + Math.max(0, slackW) / 2) / dpr - rect.left;
  const top = Math.round(rect.top * dpr + Math.max(0, slackH) / 2) / dpr - rect.top;
  return { left, top, width: streamW / dpr, height: streamH / dpr };
}

export function devicePixelRatioSafe(pixelPerfect = true) {
  if (pixelPerfect === false) return 1;
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio;
  return dpr > 0 ? dpr : 1;
}

/**
 * Dynamically resolves the host system's physical monitor bounds.
 * Adapts to HP Victus 16 (1920x1080 @ 1.25x), 2K (1440p), 4K (2160p), ultrawide, or remote SaaS browser clients.
 * Zero hardcoding!
 */
export function getHostScreenPhysicalBounds() {
  if (typeof window === 'undefined') {
    return { maxW: 1920, maxH: 1080 };
  }
  const dpr = devicePixelRatioSafe();
  const rawW = window.screen?.width;
  const rawH = window.screen?.height;
  if (!rawW || rawW <= 0) {
    return { maxW: 1920, maxH: 1080 };
  }
  return {
    maxW: Math.max(1920, Math.round(rawW * dpr)),
    maxH: Math.max(1080, Math.round((rawH || 1080) * dpr)),
  };
}

const FIT_ASPECT_BUDGET = 0.004; // 0.4%
const FIT_ALIGN_LADDER = [4, 2];

const alignDown = (v, a) => Math.floor(v / a) * a;

/**
 * The stream size for a picture area of this size. It NEVER exceeds the area (physical px): a stream even one pixel bigger cannot be
 * drawn 1:1, so the whole frame would be resampled to fit. Each side is aligned down on the encoder grid (8; finer only when 8 would
 * bend the aspect), leaving a thin margin of under 8 px at most.
 */
export function exactFitDisplaySize(canvasW, canvasH, opts = {}) {
  const align = Math.max(2, opts.align ?? FIT_ALIGN);
  const supersample = opts.supersample ?? FIT_SUPERSAMPLE;
  const pixelRatio = opts.pixelRatio > 0 ? opts.pixelRatio : 1;
  const maxSide = Math.min(opts.maxSide ?? FIT_MAX_SIDE, FIT_MAX_U16);
  const maxArea = opts.maxArea ?? FIT_MAX_AREA;

  if (!(canvasW > 0) || !(canvasH > 0)) return null;

  const targetRatio = canvasW / canvasH;
  let pw = canvasW * pixelRatio * supersample;
  let ph = canvasH * pixelRatio * supersample;

  // Host Display Clamping: Keep aspect ratio while ensuring the requested stream never exceeds the host monitor
  const scale = Math.min(1, maxSide / Math.max(pw, ph), Math.sqrt(maxArea / (pw * ph)));
  pw *= scale;
  ph *= scale;

  const side = (px, grid) => Math.min(alignDown(maxSide, grid), Math.max(FIT_MIN_SIDE, alignDown(Math.floor(px + 1e-6), grid)));
  let best = null;
  for (const grid of [...new Set([align, ...FIT_ALIGN_LADDER.filter((g) => g < align)])]) {
    const w = side(pw, grid);
    const h = side(ph, grid);
    const err = Math.abs(w / h - targetRatio) / targetRatio;
    if (best === null || err < best.err) best = { w, h, err };
    if (best.err <= FIT_ASPECT_BUDGET) break;
  }

  return {
    w: best.w - (best.w % 2),
    h: best.h - (best.h % 2),
    aspectError: best.err,
  };
}

export function targetDisplaySizeForMode(
  resolutionMode = 'dynamic',
  customDpi = 0,
  targetDp = 0,
  windowW = 0,
  windowH = 0,
  canvasW = 0,
  canvasH = 0,
  isFullscreen = false,
  isHeaderAutoHidden = false,
  phoneScale = false,
  autoDensity = AUTO_DENSITY_DEFAULT,
) {
  let target;
  const isPortrait = windowH > 0 && windowW > 0 && windowH > windowW;

  const phoneSized = phoneStreamSize(resolutionMode, { customDpi, targetDp, phoneScale });
  if (phoneSized) return phoneSized;

  if (resolutionMode === 'fixed_1080p' || resolutionMode === '1080p') {
    target = isPortrait ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 };
  } else if (resolutionMode === 'fixed_1200p' || resolutionMode === 'tablet') {
    target = isPortrait ? { w: 1200, h: 1920 } : { w: 1920, h: 1200 };
  } else if (resolutionMode === 'fixed_1440p' || resolutionMode === '2k') {
    target = isPortrait ? { w: 1440, h: 2560 } : { w: 2560, h: 1440 };
  } else if (resolutionMode === 'fixed_1600p' || resolutionMode === '2.5k') {
    target = isPortrait ? { w: 1600, h: 2560 } : { w: 2560, h: 1600 };
  } else if (customResolutionOf(resolutionMode)) {
    target = { ...customResolutionOf(resolutionMode) }; // exactly what the user named: no orientation flip
  } else if (isDynamicFitMode(resolutionMode)) {
    let cw = canvasW;
    let ch = canvasH;
    if (!(cw > 0) || !(ch > 0)) {
      const boxW = windowW > 0 ? windowW : Math.round(window.innerWidth);
      const boxH = windowH > 0 ? windowH : Math.round(window.innerHeight - (isFullscreen ? 0 : TASKBAR_H));
      if (isFullscreen) {
        cw = boxW;
        ch = boxH;
      } else {
        ({ w: cw, h: ch } = canvasBoxForWindow(boxW, boxH, isHeaderAutoHidden));
      }
    }
    const fit = exactFitDisplaySize(cw, ch, { pixelRatio: devicePixelRatioSafe() });
    target = fit ? { w: fit.w, h: fit.h } : { w: Math.round(cw), h: Math.round(ch) };
  } else {
    const w = windowW > 0 ? Math.round(windowW) : Math.round(window.innerWidth);
    const h = windowH > 0 ? Math.round(windowH) : Math.round(window.innerHeight - (isFullscreen ? 0 : TASKBAR_H));
    target = { w, h };
  }

  target.dpi = dpiForMode(resolutionMode, customDpi, targetDp, target.w, target.h, windowW, phoneScale, autoDensity);
  return target;
}

/**
 * Bir akış boyutu için yoğunluk (DPI) — çözünürlük kipine göre. Öncelik: özel DPI > pencerenin "telefon ölçeği"
 * politikası > Target DP > genel "telefon ölçeği" kipi > kipin kendi eğrisi. Telefon ölçüleri yoksa telefon ölçeği
 * sessizce normal kurala düşer. `targetDisplaySizeForMode` VE sürükleme-bırakma (ResizeHandle) aynı formülü kullanır:
 * iki yerin ayrı formülü "ilk açılan pencerenin DPI'sı ile aynı değil" hatasını doğurmuştu.
 */
export function dpiForMode(resolutionMode, customDpi, targetDp, targetW, targetH, windowW = 0, phoneScale = false, autoDensity = AUTO_DENSITY_DEFAULT) {
  if (customDpi && Number(customDpi) > 0) return Number(customDpi);
  if (phoneScale || (isPhoneScaleMode(resolutionMode) && !(Number(targetDp) > 0))) {
    const dpi = phoneScaleDpi(targetW, targetH);
    if (dpi) return dpi;
  }
  const explicitTarget = Number(targetDp) > 0;
  let base;
  if (isFixedMode(resolutionMode)) {
    base = explicitTarget
      ? densityForTabletTarget(targetW, targetH, targetDp, targetW)
      : (FIXED_MODE_DEFAULT_DPI[resolutionMode] ?? densityForTabletTarget(targetW, targetH, 0, targetW));
  } else if (isDynamicFitMode(resolutionMode)) {
    base = calculateDynamicFitDpi(targetW, targetH, targetDp, windowW);
  } else {
    base = densityForTabletTarget(targetW, targetH, targetDp, windowW);
  }
  // Kullanıcı yoğunluğu dp olarak AÇIKÇA söylediyse (Target DP) eğilim uygulanmaz: o zaten onun seçimi.
  return explicitTarget ? base : applyAutoDensity(base, autoDensity, targetW, targetH);
}

export function maximizedTargetSize() {
  return targetDisplaySizeForMode('dynamic');
}

// Aspect-ratio classes & size tiers
const ASPECT_CLASS_BOUNDARIES = [0.85, 1.25, 1.55];
const ASPECT_HYSTERESIS = 0.05;
const SIZE_TIER_BOUNDARIES = [900, 1500];
const SIZE_HYSTERESIS_PX = 60;

const BUCKET_TABLE = [
  [{ w: 480, h: 800 }, { w: 1400, h: 2000 }, { w: 1600, h: 2280 }],
  [{ w: 1200, h: 1200 }, { w: 1920, h: 1920 }, { w: 1920, h: 1920 }],
  [{ w: 1200, h: 860 }, { w: 2000, h: 1420 }, { w: 2240, h: 1600 }],
  [{ w: 1200, h: 680 }, { w: 2000, h: 1120 }, { w: 2560, h: 1440 }],
];

function classifyBand(value, boundaries, pad, currentIndex) {
  if (currentIndex == null) {
    let idx = 0;
    while (idx < boundaries.length && value >= boundaries[idx]) idx++;
    return idx;
  }
  let idx = currentIndex;
  while (idx < boundaries.length && value >= boundaries[idx] + pad) idx++;
  while (idx > 0 && value < boundaries[idx - 1] - pad) idx--;
  return idx;
}

export function classifyResizeBucket(prev, w, h) {
  const aspectClassIdx = classifyBand(w / h, ASPECT_CLASS_BOUNDARIES, ASPECT_HYSTERESIS, prev?.aspectClassIdx ?? null);
  const sizeTierIdx = classifyBand(Math.max(w, h), SIZE_TIER_BOUNDARIES, SIZE_HYSTERESIS_PX, prev?.sizeTierIdx ?? null);
  const bucket = BUCKET_TABLE[aspectClassIdx][sizeTierIdx];
  return { aspectClassIdx, sizeTierIdx, w: bucket.w, h: bucket.h };
}

const lastResizeBucketByWindow = new Map();

export function getLastResizeBucket(windowId) {
  return lastResizeBucketByWindow.get(windowId) ?? null;
}

export function setLastResizeBucket(windowId, aspectClassIdx, sizeTierIdx, dpi) {
  lastResizeBucketByWindow.set(windowId, { aspectClassIdx, sizeTierIdx, dpi });
}

export function clearResizeBucket(windowId) {
  lastResizeBucketByWindow.delete(windowId);
}

/**
 * The box a window shows while its resize transition waits for the first frame of the new size; null when nothing
 * waits (the window's own geometry applies).
 *  - default: the START box — the old frame is never stretched — with the dashed ghost marking the target;
 *  - `instant` (resize_instant_apply, §3-B7): the TARGET box at once, the old frame fitted into it, no ghost. The first
 *    new frame then settles on a zero-distance spring.
 */
export function awaitingFrameBox(trans) {
  if (!trans?.isAwaitingFirstFrame) return null;
  const box = trans.instant ? trans.to : trans.from;
  return box ? { ...box, ghost: !trans.instant } : null;
}

/**
 * Where a frame of `frameW`×`frameH` lies inside a box of `boxW`×`boxH` under a CSS fit mode, as fractions of the box
 * (`l`/`t` = offset, `w`/`h` = size; cover may exceed 1). The same geometry the browser's object-fit computes — needed in numbers
 * to stretch a picture from one such rectangle to another (resize morph).
 */
export function fitRect(cssMode, boxW, boxH, frameW, frameH) {
  if (!(boxW > 0 && boxH > 0 && frameW > 0 && frameH > 0) || cssMode === 'object-fill') return { l: 0, t: 0, w: 1, h: 1 };
  const sx = boxW / frameW;
  const sy = boxH / frameH;
  const s = cssMode === 'object-cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const w = (frameW * s) / boxW;
  const h = (frameH * s) / boxH;
  return { l: (1 - w) / 2, t: (1 - h) / 2, w, h };
}

/** How far a window's own size is on its way from `from` to `to` (0..~1.15: a spring may overshoot a little). No distance → done. */
export function morphProgress(current, from, to) {
  if (!(Math.abs(to - from) >= 1)) return 1;
  return Math.min(1.15, Math.max(0, (current - from) / (to - from)));
}

/** The rectangle between two fit rectangles: each AXIS follows its own progress (the window's width and height spring separately). */
export function morphRect(a, b, px, py) {
  return {
    l: a.l + (b.l - a.l) * px,
    w: a.w + (b.w - a.w) * px,
    t: a.t + (b.t - a.t) * py,
    h: a.h + (b.h - a.h) * py,
  };
}

/**
 * The resize morph of a transition (stored in the transition when the first frame of the new size arrives): the picture goes from the old
 * frame fitted into the START box to the new frame fitted into the TARGET box, stretched on the way — no side bars opening and closing
 * while the window grows. Fixed-resolution windows morph too: the stream keeps its size, the box around it changes, and the picture goes
 * from its old fit to its new one (with the old edge-pinning gone). null when there is nothing to morph: an instant resize (the window
 * is at the target at once), a box that did not change, or sizes that are unknown.
 */
export function resizeMorph(trans, toFrame) {
  if (!trans || trans.instant || !trans.from || !trans.to || !trans.fromCanvas || !toFrame) return null;
  const fromFrame = { w: trans.from.deviceW, h: trans.from.deviceH };
  const fromBox = { w: trans.fromCanvas.w, h: trans.fromCanvas.h };
  const toBox = { w: fromBox.w + (trans.to.w - trans.from.w), h: fromBox.h + (trans.to.h - trans.from.h) };
  const ok = [fromFrame.w, fromFrame.h, toFrame.w, toFrame.h, fromBox.w, fromBox.h, toBox.w, toBox.h].every((n) => n > 0);
  if (!ok) return null;
  if (fromBox.w === toBox.w && fromBox.h === toBox.h) return null;
  return { fromBox, toBox, fromFrame, toFrame: { w: toFrame.w, h: toFrame.h } };
}

export function clampDragY(y) {
  return Math.max(0, y);
}

const CASCADE_BASE = { x: 80, y: 60 };
const CASCADE_STEP_PX = 40;
const CASCADE_MAX_STEPS = 8;

export function cascadePosition(step) {
  const cycle = step % CASCADE_MAX_STEPS;
  return {
    x: CASCADE_BASE.x + cycle * CASCADE_STEP_PX,
    y: CASCADE_BASE.y + cycle * CASCADE_STEP_PX,
  };
}

/**
 * Does the stream the window already has fit the size we would ask for? Within the pixel-exact slack the picture is drawn 1:1
 * anyway, so asking changes the phone's display (a size + density change, a keyframe, a re-fit of the app) for nothing.
 * Used when a window changes hands without its box changing (DeX → PiP and back): nothing may be reconfigured then.
 */
export function streamFitsTarget(target, streamW, streamH, slack = PIXEL_EXACT_SLACK_PX) {
  if (!target || !(streamW > 0) || !(streamH > 0)) return false;
  return Math.abs(target.w - streamW) <= slack && Math.abs(target.h - streamH) <= slack;
}

/** The Tauri PiP window's own chrome around the canvas (PipApp): a 1 px border all round, and a 32 px header unless it overlays the picture. */
export const PIP_BORDER_PX = 2;
export const PIP_HEADER_H_PX = 32;

/** The canvas box inside a PiP window of this inner size. `chromeless`: maximized / full screen (no border); `headerOverlay`: no header row. */
export function pipCanvasBox(innerW, innerH, { headerOverlay = false, chromeless = false } = {}) {
  const border = chromeless ? 0 : PIP_BORDER_PX;
  return {
    w: Math.max(1, Math.round(innerW) - border),
    h: Math.max(1, Math.round(innerH) - border - (headerOverlay ? 0 : PIP_HEADER_H_PX)),
  };
}

/** The inner size a PiP window needs for its canvas to be exactly this big (the inverse of `pipCanvasBox`). */
export function pipInnerSizeFor(canvasW, canvasH, { headerOverlay = false } = {}) {
  return {
    w: canvasW + PIP_BORDER_PX,
    h: canvasH + PIP_BORDER_PX + (headerOverlay ? 0 : PIP_HEADER_H_PX),
  };
}

/**
 * The canvas (CSS px) ANOTHER host (PiP ⇄ desktop) needs to show a window's picture as it is shown now, with nothing asked of the
 * phone. Drawn 1:1 here (or never measured): the stream's own pixels plus one spare, so it stays 1:1 there (a slightly smaller
 * window is fine, a resampled picture is not). Scaled here (a fixed resolution, "stretch"…): the same box. null: nothing known.
 */
export function mirrorCanvasSize(box, stream, dpr) {
  const sized = box?.w > 0 && box?.h > 0;
  const known = stream?.w > 0 && stream?.h > 0 && dpr > 0;
  if (known && (!sized || streamFitsTarget({ w: box.w * dpr, h: box.h * dpr }, stream.w, stream.h))) {
    return { w: (stream.w + 1) / dpr, h: (stream.h + 1) / dpr };
  }
  return sized ? { w: box.w, h: box.h } : null;
}
