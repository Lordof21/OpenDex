// What app shortcuts, pinned taskbar buttons and "Send to" ask of OpenDeX (src-tauri/launch.rs), carried out in the main
// window. An app asked for while no phone is connected waits (at most three, for a few minutes); the panel shows the list.
import { create } from 'zustand';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { logger } from '../lib/logger.js';
import { useSystemStore } from '../state/systemStore.js';
import { getCachedApp } from '../desktop/appRegistry.js';
import { fsApi } from '../files/fsApi.js';
import { grantPaths } from '../files/tauriBridge.js';
import { summarizeJob, TERMINAL, useTransferStore } from '../files/transferStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { takeScreenshot } from '../window/screenshot.js';
import { t } from '../i18n/index.js';

export const LAUNCH_EVENT = 'opendex://launch';
/** Main window → a popped-out window: take your own picture (its canvas is in its webview). */
export const SCREENSHOT_EVENT = 'opendex://screenshot';
export const WAITING_MAX = 3;
export const WAITING_MS = 3 * 60_000;
const INBOX = 'OpenDeX';

/** Mirrored to the panel: apps waiting for the phone, and how the last "Send to" went. */
export const useLaunchStore = create(() => ({ waiting: [], send: null }));

let expiry = null;

function setWaiting(waiting) {
  useLaunchStore.setState({ waiting });
  clearTimeout(expiry);
  if (waiting.length) expiry = setTimeout(() => setWaiting([]), WAITING_MS);
}

export function dropWaiting(pkg) {
  setWaiting(useLaunchStore.getState().waiting.filter((app) => app.package !== pkg));
}

/** False when the list is full. The same app is not listed twice. */
function hold(app) {
  const { waiting } = useLaunchStore.getState();
  if (waiting.some((w) => w.package === app.package)) return true;
  if (waiting.length >= WAITING_MAX) return false;
  setWaiting([...waiting, app]);
  return true;
}

/** How long a finished send stays on the panel. */
const RESULT_MS = 15_000;
let resultExpiry = null;

/** The panel's line about the last send; a result goes away by itself, "sending" stays until there is one. */
function show(text, tone) {
  useLaunchStore.setState({ send: { text, tone } });
  clearTimeout(resultExpiry);
  if (tone !== 'info') resultExpiry = setTimeout(() => useLaunchStore.setState({ send: null }), RESULT_MS);
}

const status = (text, tone) => {
  show(text, tone);
  useSystemStore.getState().pushToast(text, { tone });
};

/** `Download/OpenDeX` on the phone's internal storage. */
async function phoneInbox() {
  const places = await fsApi.places();
  const root = places?.phone?.find((p) => p.kind === 'internal') || places?.phone?.[0];
  if (!root) throw new Error(t('files.telefon_bagli_degil'));
  const device = root.device ?? places.device;
  const downloads = `${root.path.replace(/\/$/, '')}/Download`;
  try {
    await fsApi.mkdir({ provider: 'phone', path: downloads, device }, INBOX);
  } catch {
    /* it is there already; if it really cannot be made, the transfer says why */
  }
  return { provider: 'phone', path: `${downloads}/${INBOX}`, device };
}

/** The job's last state is what the panel shows. */
function followJob(id) {
  const settled = () => {
    const job = useTransferStore.getState().jobs[id];
    if (!job || !TERMINAL.has(job.state)) return false;
    const { message, tone } = summarizeJob(job);
    show(message, tone === 'info' ? 'warning' : tone);                 // a cancelled job is over too
    return true;
  };
  if (settled()) return;
  const stop = useTransferStore.subscribe(() => {
    if (settled()) stop();
  });
}

export async function sendToPhone(paths) {
  if (useSystemStore.getState().connectionState !== 'connected') {
    status(t('links.send_no_phone'), 'error');
    return;
  }
  status(t('links.sending', { count: paths.length }), 'info');
  try {
    const grants = await grantPaths(paths);
    const job = await useTransferStore.getState().start({
      op: 'copy',
      sources: grants.map((g) => ({ provider: 'pc', path: g.path })),
      dest: await phoneInbox(),
      policy: 'keep_both',                                      // nobody is at a dialog: nothing is overwritten
    });
    followJob(job.id);
  } catch (err) {
    status(err.message || t('links.send_failed'), 'error');
  }
}

/** The taskbar menu's "screenshot": of the window in focus, else the one on top. */
export async function screenshotFocused() {
  const shown = useWindowStore.getState().windows.filter((w) => !w.minimized);
  const win = shown.find((w) => w.focused) || shown.sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0))[0];
  if (!win) {
    useSystemStore.getState().pushToast(t('screenshot.no_picture'), { tone: 'warning' });
    return;
  }
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const own = await WebviewWindow.getByLabel(`os-window-${win.id}`);
  if (own) await own.emitTo(`os-window-${win.id}`, SCREENSHOT_EVENT, win.id);
  else await takeScreenshot(win.id, win.title);
}

/** "Send to → OpenDeX" exists in Explorer only while a phone is there to receive. */
function offerSendTo(state) {
  if (state === 'connected') invokeShell('set_send_to', { title: t('links.send_to_title') });
  else if (state === 'disconnected') invokeShell('set_send_to', { title: null });
}

/** Starts carrying out launch requests. `openApp(app, where)` is the desktop host's open: a shortcut asks for a window of the
 *  app's own, also when the DeX desktop had to be opened to connect the phone. Returns the stop function. */
export function connectLaunches(openApp) {
  let queue = Promise.resolve(); // one at a time: the phone starts one app before the next
  const enqueue = (job) => {
    queue = queue.then(job).catch((err) => logger.warn('links', 'istek yerine getirilemedi', err));
    return queue;
  };
  const connected = () => useSystemStore.getState().connectionState === 'connected';

  const request = (launch) => {
    if (launch.kind === 'screenshot') {
      enqueue(screenshotFocused);
      return;
    }
    if (launch.kind === 'launcher') {                          // four fingers on the phone app; without a phone there is none
      if (connected()) useSystemStore.getState().setLaunchpadOpen(true);
      return;
    }
    if (launch.kind === 'send') {
      invokeShell('flyout_show');                               // the desktop may be hidden: the panel says how it went
      enqueue(() => sendToPhone(launch.paths));
      return;
    }
    const app = {
      package: launch.package,
      display_name: launch.name || getCachedApp(launch.package)?.display_name || launch.package,
    };
    if (connected()) {
      enqueue(() => openApp(app, 'window'));
      return;
    }
    if (!hold(app)) useSystemStore.getState().pushToast(t('links.waiting_full', { count: WAITING_MAX }), { tone: 'warning' });
    invokeShell('flyout_show');
  };

  const take = async () => ((await invokeShell('take_launches')) || []).forEach(request);

  offerSendTo(useSystemStore.getState().connectionState);
  const stops = [
    listenShell(LAUNCH_EVENT, take),
    useSystemStore.subscribe((state, previous) => {
      if (state.connectionState === previous.connectionState) return;
      offerSendTo(state.connectionState);
      if (state.connectionState !== 'connected') return;
      const { waiting } = useLaunchStore.getState();
      setWaiting([]);
      waiting.forEach((app) => enqueue(() => openApp(app, 'window')));
    }),
  ];
  take();
  return () => stops.forEach((stop) => stop());
}
