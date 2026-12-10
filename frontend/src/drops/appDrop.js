// Files dragged from Explorer onto OpenDeX (outside the Files window, which takes its own drops): packages are installed;
// other files dropped on an app window are shared into that app, and elsewhere on the desktop they go to Download/OpenDeX.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';
import { grantPaths, listenExternalDrops } from '../files/tauriBridge.js';
import { sendToPhone } from '../links/launches.js';
import { isPhoneApp } from '../links/appLinks.js';
import { useSystemStore } from '../state/systemStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { t } from '../i18n/index.js';

const PACKAGE_FILE = /\.(apk|apks|xapk|apkm)$/i;
export const isPackageFile = (path) => PACKAGE_FILE.test(path);

const fileName = (path) => path.split(/[\\/]/).pop();
const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

/** The app window under the point; null on the desktop; undefined where something else takes the drop (the Files window). */
export function windowAt(x, y) {
  const top = document.elementFromPoint?.(x, y);
  if (top?.closest?.('[data-files-root]')) return undefined;
  const hit = top?.closest?.('[data-window-frame-id], canvas[data-window-id]');
  return hit?.getAttribute('data-window-frame-id') ?? hit?.getAttribute('data-window-id') ?? null;
}

async function install(grant) {
  const name = fileName(grant.path);
  toast(t('drops.installing', { name }), 'info');
  const result = await api.post('/api/apps/install', { path: grant.path });
  if (result.ok) {
    toast(t('drops.installed', { name }), 'success');
    return;
  }
  const reason = t(`drops.reason_${result.code}`);
  const where = result.phone_path ? ` ${t('drops.left_on_phone', { path: result.phone_path })}` : '';
  toast(`${t('drops.not_installed', { name })} ${reason}${where}`, result.phone_path ? 'warning' : 'error');
}

async function share(grant, win) {
  const result = await api.post('/api/windows/share', { window_id: win.id, path: grant.path });
  const values = { name: fileName(grant.path), app: win.title || win.package, path: result.phone_path };
  toast(t(result.ok ? 'drops.shared' : 'drops.not_accepted', values), result.ok ? 'success' : 'warning');
}

/** `windowId`: the window dropped on (null: the desktop). One file after the other. */
export async function handleDrop(paths, windowId) {
  const state = useSystemStore.getState();
  if (state.connectionState !== 'connected') {
    toast(t('links.send_no_phone'), 'error');
    return;
  }
  const win = windowId ? useWindowStore.getState().windows.find((w) => w.id === windowId) : null;
  const packages = paths.filter(isPackageFile);
  const others = paths.filter((p) => !isPackageFile(p));
  try {
    if (packages.length) for (const grant of await grantPaths(packages)) await install(grant);
    if (!others.length) return;
    if (win && isPhoneApp(win.package)) for (const grant of await grantPaths(others)) await share(grant, win);
    else await sendToPhone(others);
  } catch (err) {
    logger.warn('drops', 'bırakılan dosya işlenemedi', err);
    toast(err.message || t('links.send_failed'), 'error');
  }
}

/**
 * Listens for drops in this webview. `ownWindowId`: a popped-out window (the whole page is that window).
 * Returns what the drag is over, for the hint: null, 'window' or 'desktop'.
 */
export function useAppDrop(ready, ownWindowId = null) {
  const [over, setOver] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let off = () => {};
    let alive = true;
    listenExternalDrops(({ type, x, y, paths }) => {
      const target = ownWindowId ?? windowAt(x, y);
      if (type === 'leave' || target === undefined) {
        setOver(null);
        return;
      }
      if (type === 'over') {
        setOver(target ? 'window' : 'desktop');
        return;
      }
      setOver(null);
      if (type === 'drop' && paths?.length) handleDrop(paths, target);
    }).then((unlisten) => {
      if (alive) off = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      off();
    };
  }, [ready, ownWindowId]);
  return over;
}
