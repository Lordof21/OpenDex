// A window's screenshot: the picture as the decoder drew it (full stream resolution, no frame around it), saved to
// Pictures\OpenDeX and put on the clipboard. Works on the desktop and in a popped-out window — each has its own canvas.
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { useSystemStore } from '../state/systemStore.js';
import { t } from '../i18n/index.js';

const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

/** The largest canvas of the window: its picture. */
export function pictureOf(winId) {
  const canvases = [...document.querySelectorAll(`canvas[data-window-id="${CSS.escape(winId)}"]`)];
  return canvases.filter((c) => c.width > 0 && c.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;
}

/** "WhatsApp 2026-12-10 14.32.05" */
export function screenshotName(title, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `${title || 'OpenDeX'} ${date} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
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

export async function takeScreenshot(winId, title) {
  const canvas = pictureOf(winId);
  if (!canvas) {
    toast(t('screenshot.no_picture'), 'warning');
    return false;
  }
  try {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('empty picture');
    let copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch (err) {
      logger.warn('screenshot', 'panoya kopyalanamadı', err);       // the file is still written
    }
    const path = await save(screenshotName(title), blob);
    toast(t(copied ? 'screenshot.saved_copied' : 'screenshot.saved', { path }), 'success');
    return true;
  } catch (err) {
    logger.warn('screenshot', 'ekran görüntüsü alınamadı', err);
    toast(t('screenshot.failed'), 'error');
    return false;
  }
}
