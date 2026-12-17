/** Display density (DPI) rules: ergonomic curves, the automatic-density bias, layout breakpoints, Workspace task density. */
import { devicePixelRatioSafe, getHostScreenPhysicalBounds } from './screen.js';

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
