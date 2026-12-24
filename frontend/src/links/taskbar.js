// What the Windows taskbar shows for OpenDeX (src-tauri/taskbar.rs): the right-click menu with the recent phone apps, the
// unread badge on an app window's button, and the progress of file transfers on the desktop's. Runs in the main window.
import { invokeShell } from '../lib/tauriShell.js';
import { logger } from '../lib/logger.js';
import { isWindows } from '../lib/platform.js';
import { appTitleFor } from '../desktop/appRegistry.js';
import { decayedScore } from '../taskbar/launcher/launcherModel.js';
import { useLauncherStore } from '../taskbar/launcher/launcherStore.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { TERMINAL, useTransferStore } from '../files/transferStore.js';
import { t } from '../i18n/index.js';
import { isPhoneApp } from './appLinks.js';

export const RECENT_MAX = 6;
const SETTLE_MS = 400;
const BADGE_SIDE = 32;

/** The most used phone apps, newest habits first (the launcher's own measure). */
export function recentApps(usage, now = Date.now()) {
  return Object.keys(usage || {})
    .filter(isPhoneApp)
    .sort((a, b) => decayedScore(usage[b], now) - decayedScore(usage[a], now))
    .slice(0, RECENT_MAX)
    .map((pkg) => ({ package: pkg, name: appTitleFor(pkg) }));
}

/** Unread notifications per app; ongoing ones (a download, a hotspot) are not messages. */
export function unreadByPackage(notifications) {
  const counts = {};
  for (const n of notifications || []) {
    if (!n.read && !n.is_ongoing && n.package) counts[n.package] = (counts[n.package] || 0) + 1;
  }
  return counts;
}

/** A red dot with the count, as RGBA pixels. */
function badgePixels(count) {
  const canvas = document.createElement('canvas');
  canvas.width = BADGE_SIDE;
  canvas.height = BADGE_SIDE;
  const context = canvas.getContext('2d');
  const half = BADGE_SIDE / 2;
  context.fillStyle = '#d92d20';
  context.beginPath();
  context.arc(half, half, half, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#ffffff';
  context.font = `bold ${count > 9 ? 18 : 22}px "Segoe UI", sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(count > 99 ? '99' : String(count), half, half + 1);
  return Array.from(context.getImageData(0, 0, BADGE_SIDE, BADGE_SIDE).data);
}

/** Share of the bytes of all running transfers, 0-100; null when nothing runs. */
export function transferPercent(jobs) {
  const active = Object.values(jobs || {}).filter((job) => !TERMINAL.has(job.state));
  if (!active.length) return null;
  const total = active.reduce((sum, job) => sum + (job.total_bytes || 0), 0);
  const done = active.reduce((sum, job) => sum + (job.done_bytes || 0), 0);
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0;
}

const debounce = (fn) => {
  let timer = null;
  const run = () => {
    clearTimeout(timer);
    timer = setTimeout(() => Promise.resolve(fn()).catch((err) => logger.warn('links', 'görev çubuğu güncellenemedi', err)), SETTLE_MS);
  };
  run.cancel = () => clearTimeout(timer);
  return run;
};

async function popOutLabels() {
  const { getAllWebviewWindows } = await import('@tauri-apps/api/webviewWindow');
  return new Set((await getAllWebviewWindows()).map((w) => w.label));
}

/** Keeps the taskbar current. Returns the stop function. */
export function connectTaskbar() {
  const badges = new Map(); // window id → count shown
  const packages = new Map(); // window id → its app

  const writeBadges = debounce(async () => {
    const labels = await popOutLabels();
    const unread = unreadByPackage(useNotificationStore.getState().notifications);
    const shown = new Set();
    for (const win of useWindowStore.getState().windows) {
      if (!labels.has(`os-window-${win.id}`) || !isPhoneApp(win.package)) continue;
      shown.add(win.id);
      const count = unread[win.package] || 0;
      if ((badges.get(win.id) || 0) === count) continue;
      badges.set(win.id, count);
      packages.set(win.id, win.package);
      await invokeShell('set_window_badge', { label: `os-window-${win.id}`, package: win.package, count, rgba: count ? badgePixels(count) : null });
    }
    for (const id of [...badges.keys()]) {
      if (shown.has(id)) continue;
      // Windows' badge goes with its button; a dock keeps the number of an app whose window closed.
      const last = badges.get(id);
      badges.delete(id);
      if (last && !isWindows()) await invokeShell('set_window_badge', { label: `os-window-${id}`, package: packages.get(id) || '', count: 0, rgba: null });
      packages.delete(id);
    }
  });

  const writeMenu = debounce(() => invokeShell('set_jump_list', {
    labels: { recent: t('links.menu_recent'), dex: t('flyout.dexe_gec'), panel: t('links.menu_panel'), screenshot: t('links.menu_screenshot') },
    recent: recentApps(useLauncherStore.getState().usage),
  }));

  let percent = null;
  const writeProgress = debounce(async () => {
    const next = transferPercent(useTransferStore.getState().jobs);
    if (next === percent) return;
    percent = next;
    const { getCurrentWindow, ProgressBarStatus } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setProgressBar(
      next === null ? { status: ProgressBarStatus.None } : { status: ProgressBarStatus.Normal, progress: next },
    );
  });

  const stops = [
    useNotificationStore.subscribe((s, p) => { if (s.notifications !== p.notifications) writeBadges(); }),
    useWindowStore.subscribe((s, p) => { if (s.windows !== p.windows) writeBadges(); }),
    useLauncherStore.subscribe((s, p) => { if (s.usage !== p.usage) writeMenu(); }),
    useTransferStore.subscribe((s, p) => { if (s.jobs !== p.jobs) writeProgress(); }),
  ];
  writeMenu();
  return () => {
    stops.forEach((stop) => stop());
    [writeBadges, writeMenu, writeProgress].forEach((job) => job.cancel());
  };
}
