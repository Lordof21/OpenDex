/** From a window's box to the stream it asks for: frame chrome, pixel-exact boxes, target size + DPI per resolution mode. */
import { TASKBAR_H, devicePixelRatioSafe } from './screen.js';
import { AUTO_DENSITY_DEFAULT, applyAutoDensity, calculateDynamicFitDpi, densityForTabletTarget } from './density.js';
import {
  FIXED_MODE_DEFAULT_DPI, customResolutionOf, isDynamicFitMode, isFixedMode, isPhoneScaleMode, phoneScaleDpi, phoneStreamSize,
} from './resolutionMode.js';

export const FRAME_BORDER_PX = 2; // 1px border, left + right (and top + bottom)
// TitleBar.jsx is `h-9` = 36px (its own border-b is INSIDE that height; Windows 11 uses 32, Android desktop windowing 40dp), the same bar as the PiP's. Single source
// for the visible-header chrome: a size computed with another height comes out short or tall by the difference.
export const TITLEBAR_H_PX = 36;
export const FRAME_CHROME_H_PX = FRAME_BORDER_PX + TITLEBAR_H_PX; // 38: frame borders + visible title bar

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
/** Akış kutudan en çok bu kadar BÜYÜKSE yine 1:1 çizilir, fazlası kırpılır: 8'e yukarı yuvarlamanın payı + kutunun kendi yuvarlaması. */
export const PIXEL_EXACT_CROP_PX = FIT_ALIGN + 1;

/**
 * Akışı 1:1 (bir akış pikseli = bir ekran pikseli) gösterecek canvas kutusu, kapsayıcıya göre CSS px; uymuyorsa null.
 *
 * Akış 8'in katıdır (kodlayıcı hizası), pencerenin fiziksel boyutu değil: 800 px'lik akış 801 px'lik kutuya `object-fit` ile
 * %0,1 büyütülünce TÜM kare yeniden örneklenir ve metin bulanıklaşır (PiP'te en belirgin: OS penceresi her boyutu alabilir).
 * Windows ölçeklemesinde (1,25) kutunun kenarı yarım fiziksel piksele de düşebilir; o da her pikseli iki komşuya böler. Burada
 * akış, kutuya `slack` pikselden yakınsa kendi boyutunda (CSS = akış / dpr) ve sol-üst köşesi TAM fiziksel piksele oturacak
 * şekilde ortalanır. Akış kutudan birkaç piksel büyükse de öyle: taşan kenarlar kırpılır (kapsayıcı overflow-hidden). Daha büyükse ya
 * da çok küçükse (gerçek ölçekleme isteniyor) null: object-fit sürer.
 *
 * @param rect   kapsayıcının getBoundingClientRect'i (CSS px, görünüm alanına göre)
 */
export function pixelExactBox(rect, dpr, streamW, streamH, slack = PIXEL_EXACT_SLACK_PX) {
  if (!(dpr > 0 && streamW > 0 && streamH > 0 && rect?.width > 0 && rect?.height > 0)) return null;
  const physW = rect.width * dpr;
  const physH = rect.height * dpr;
  const slackW = physW - streamW;
  const slackH = physH - streamH;
  if (slackW < -PIXEL_EXACT_CROP_PX || slackH < -PIXEL_EXACT_CROP_PX || slackW > slack || slackH > slack) return null;
  // Negative slack → negative offset: what is over is cut evenly from both sides.
  const left = Math.round(rect.left * dpr + slackW / 2) / dpr - rect.left;
  const top = Math.round(rect.top * dpr + slackH / 2) / dpr - rect.top;
  return { left, top, width: streamW / dpr, height: streamH / dpr };
}

const alignDown = (v, a) => Math.floor(v / a) * a;
const alignUp = (v, a) => Math.ceil(v / a) * a;

/**
 * The stream size for a picture area of this size. Each side is aligned UP on the encoder grid (8), so the picture always covers the
 * area: it is drawn 1:1 and the under-8 px that stick out are cropped (pixelExactBox). Aligning down left black strips. Only at the
 * size ceilings, which may not be passed, a side is aligned down.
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

  const side = (px, round) => Math.min(alignDown(maxSide, align), Math.max(FIT_MIN_SIDE, round(px, align)));
  const up = (px, grid) => alignUp(px - 1e-6, grid);
  const down = (px, grid) => alignDown(px + 1e-6, grid);
  let w = side(pw, scale < 1 ? down : up);
  let h = side(ph, scale < 1 ? down : up);
  if (w * h > maxArea) {
    w = side(pw, down);
    h = side(ph, down);
  }

  return {
    w: w - (w % 2),
    h: h - (h % 2),
    aspectError: Math.abs(w / h - targetRatio) / targetRatio,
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
