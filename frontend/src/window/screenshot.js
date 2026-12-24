// A window's screenshot: the picture as the decoder drew it (full stream resolution, no frame around it), saved to the screenshot
// folder (Pictures\OpenDeX unless the settings name another) and put on the clipboard. Works on the desktop and in a popped-out
// window — each has its own canvas. The whole picture, or `region`: a rectangle of it in the picture's own pixels (captureRegion.js).
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { useSystemStore } from '../state/systemStore.js';
import { showShelf } from './captureStore.js';
import { t } from '../i18n/index.js';

const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

/** The largest canvas of the window: its picture. */
export function pictureOf(winId) {
  const canvases = [...document.querySelectorAll(`canvas[data-window-id="${CSS.escape(winId)}"]`)];
  return canvases.filter((c) => c.width > 0 && c.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;
}

/** "WhatsApp 2026-12-10 14.32.05" (a part of the picture: "WhatsApp 2026-12-10 14.32.05 alan") */
export function screenshotName(title, now = new Date(), area = false) {
  const two = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const stamp = `${title || 'OpenDeX'} ${date} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  return area ? `${stamp} ${t('screenshot.area_suffix')}` : stamp;
}

/** A copy of the window's picture at this moment (area selection holds it still, as Windows does); null when there is none. */
export function holdPicture(winId) {
  const picture = pictureOf(winId);
  if (!picture) return null;
  const copy = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
  try {
    const context = copy.getContext('2d', { alpha: false });
    if (!context) return null;
    context.drawImage(picture, 0, 0);
    return copy;
  } catch (err) {
    logger.warn('screenshot', 'kare tutulamadı', err);              // the selection then runs over the live picture
    return null;
  }
}

/** The part of a picture, as a PNG. `region` null: all of it. */
async function pngOf(canvas, region) {
  let source = canvas;
  let temp = null;
  if (region) {
    const x = Math.max(0, Math.min(region.x, canvas.width - 1));
    const y = Math.max(0, Math.min(region.y, canvas.height - 1));
    const w = Math.max(1, Math.min(region.w, canvas.width - x));
    const h = Math.max(1, Math.min(region.h, canvas.height - y));
    temp = Object.assign(document.createElement('canvas'), { width: w, height: h });
    temp.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    source = temp;
  }
  try {
    return await new Promise((resolve) => source.toBlob(resolve, 'image/png'));
  } finally {
    if (temp) {
      temp.width = 0;
      temp.height = 0;
    }
  }
}

/** Tiny 96px thumbnail Blob URL for the 48×48 capture shelf (avoids pinning a multi-MB full-res PNG in memory). */
async function shelfThumbOf(canvas, region, fallbackBlob) {
  if (!fallbackBlob || fallbackBlob.size <= 256 * 1024) return URL.createObjectURL(fallbackBlob);
  try {
    const sx = region ? Math.max(0, Math.min(region.x, canvas.width - 1)) : 0;
    const sy = region ? Math.max(0, Math.min(region.y, canvas.height - 1)) : 0;
    const sw = region ? Math.max(1, Math.min(region.w, canvas.width - sx)) : canvas.width;
    const sh = region ? Math.max(1, Math.min(region.h, canvas.height - sy)) : canvas.height;
    const scale = Math.min(1, 96 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const small = Object.assign(document.createElement('canvas'), { width: w, height: h });
    try {
      const ctx = small.getContext?.('2d', { alpha: false });
      if (!ctx) return URL.createObjectURL(fallbackBlob);
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, w, h);
      const mini = await new Promise((resolve) => small.toBlob?.(resolve, 'image/jpeg', 0.8));
      return URL.createObjectURL(mini || fallbackBlob);
    } finally {
      small.width = 0;
      small.height = 0;
    }
  } catch {
    return URL.createObjectURL(fallbackBlob);
  }
}

async function save(name, blob) {
  if (inTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('save_screenshot', new Uint8Array(await blob.arrayBuffer()), { headers: { 'x-name': encodeURIComponent(name) } });
  }
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name}.png` });
  link.click();
  URL.revokeObjectURL(link.href);
  return `${name}.png`;
}

/** `held`: a picture from holdPicture to cut from, instead of what the window shows now. */
export async function takeScreenshot(winId, title, region = null, held = null) {
  const canvas = held || pictureOf(winId);
  if (!canvas) {
    toast(t('screenshot.no_picture'), 'warning');
    return false;
  }
  try {
    const blob = await pngOf(canvas, region);
    if (!blob) throw new Error('empty picture');
    let copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch (err) {
      logger.warn('screenshot', 'panoya kopyalanamadı', err);       // the file is still written
    }
    const path = await save(screenshotName(title, new Date(), Boolean(region)), blob);
    const thumb = await shelfThumbOf(canvas, region, blob);
    showShelf({ winId, kind: 'image', title, path, copied, thumb });
    return true;
  } catch (err) {
    logger.warn('screenshot', 'ekran görüntüsü alınamadı', err);
    toast(t('screenshot.failed'), 'error');
    return false;
  }
}
