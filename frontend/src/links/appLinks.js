// A phone app as a Windows app, the page's side: renders the app's icon for the shell, writes shortcuts and gives a popped-out
// window the app's identity (src-tauri/app_links.rs). Outside the desktop app everything here is a no-op.
import { authedUrl } from '../lib/apiToken.js';
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { useSystemStore } from '../state/systemStore.js';
import { isMirrorPackage } from '../window/mirrorPackage.js';
import { t } from '../i18n/index.js';

export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

/** A real app on the phone: not one of OpenDeX's own windows, a mirror or a crop of a window. */
export const isPhoneApp = (pkg) =>
  typeof pkg === 'string' && /^[A-Za-z]\w*(\.\w+)+$/.test(pkg) && !pkg.startsWith('com.opendex.') && !isMirrorPackage(pkg);

/** Can this page offer Windows shortcuts for an app? */
export const canLink = (pkg) => inTauri() && isPhoneApp(pkg);

async function shell(command, args) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(command, args);
}

/** The app's icon at every size Windows asks for, as PNG bytes. */
async function iconFrames(pkg) {
  // Past the HTTP cache: the desktop's <img> loads the same address without an Origin, the answer to that carries no CORS
  // header and is kept for a day, and a fetch served from it fails ("Failed to fetch") in the packaged app.
  const res = await fetch(authedUrl(`/api/apps/icon-v2/${encodeURIComponent(pkg)}`), { cache: 'no-store' });
  if (!res.ok) throw new Error(`icon ${res.status}`);
  const image = await createImageBitmap(await res.blob());
  try {
    return await Promise.all(ICON_SIZES.map(async (size) => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      try {
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        const scale = Math.min(size / image.width, size / image.height);
        const [width, height] = [image.width * scale, image.height * scale];
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }));
  } finally {
    image.close?.();
  }
}

const saved = new Map(); // package → the promise of its icon file

/** The icon file is written once per run; without it a shortcut simply shows the OpenDeX icon. */
export function ensureIcon(pkg) {
  if (!saved.has(pkg)) {
    saved.set(pkg, iconFrames(pkg)
      .then((frames) => shell('save_app_icon', { package: pkg, frames }))
      .catch((err) => {
        saved.delete(pkg);
        logger.warn('links', `${pkg} simgesi hazırlanamadı`, err);
      }));
  }
  return saved.get(pkg);
}

const toast = (message, tone) => useSystemStore.getState().pushToast(message, { tone });

/** "Add to the Windows desktop / Start menu": `place` is 'desktop' | 'start'. */
export async function createShortcut(app, place) {
  const pkg = app.package;
  const name = app.display_name || pkg;
  try {
    await ensureIcon(pkg);
    await shell('create_app_shortcut', { package: pkg, name, title: t('links.shortcut_title', { name }), place });
    toast(t(place === 'desktop' ? 'links.added_desktop' : 'links.added_start', { name }), 'success');
    return true;
  } catch (err) {
    logger.warn('links', 'kısayol yazılamadı', err);
    toast(t('links.shortcut_failed', { name }), 'error');
    return false;
  }
}

/**
 * "Show the phone's apps in Windows search": the shell makes the Start menu list exactly `apps` (an empty list takes them all
 * away again; shortcuts added by hand stay). Returns how many are in place.
 */
export async function syncAppSearch(apps) {
  if (!inTauri()) return 0;
  const list = (apps || []).filter((app) => isPhoneApp(app.package));
  const queue = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let app = queue.shift(); app; app = queue.shift()) await ensureIcon(app.package);   // the icon file first: the shortcut points at it
  }));
  return shell('sync_app_search', {
    apps: list.map((app) => {
      const name = app.display_name || app.package;
      return { package: app.package, name, title: t('links.shortcut_title', { name }) };
    }),
  });
}

/** The popped-out window of an app gets the app's own taskbar button and icon. */
export async function identifyAppWindow(winId, pkg, name) {
  if (!canLink(pkg)) return;
  try {
    await ensureIcon(pkg);
    await shell('identify_app_window', { label: `os-window-${winId}`, package: pkg, name: name || pkg });
  } catch (err) {
    logger.warn('links', 'pencere kimliği verilemedi', err);
  }
}
