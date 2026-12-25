// Talking to the desktop shell and to the app's other webviews. Outside Tauri every call is a quiet no-op.
import { inTauri } from './isTauri.js';
import { logger } from './logger.js';

/** Is this page the tray quick panel (`/?flyout=1`)? It mirrors the main window and must not act as a second desktop. */
export const isFlyoutWebview = () =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('flyout');

/** Is this page an OS-popped PiP window (`/?pip=...` or `/?wspip=...`)? */
export const isPipWebview = () => {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.has('pip') || params.has('wspip');
};

/** Is this page a standalone OpenDeX utility window (`/?app=files|updates`)? */
export const isOwnAppWebview = () =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('app');

/** Is this page the button beside Windows' "Open" window (`/?pick=1`)? */
const isPickWebview = () =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('pick');

/** Any secondary WebView2 window (not the main DeX desktop). */
export const isSecondaryWebview = () => isFlyoutWebview() || isPipWebview() || isOwnAppWebview() || isPickWebview();

/** A shell command (src-tauri). Resolves null when there is no shell or the command fails. */
export async function invokeShell(command, args) {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke(command, args);
  } catch (err) {
    logger.warn('shell', `${command} başarısız`, err);
    return null;
  }
}

/** To a single target webview label. False when it could not be sent. */
export async function emitToShell(target, name, payload) {
  if (!inTauri()) return false;
  try {
    const { emitTo } = await import('@tauri-apps/api/event');
    await emitTo(target, name, payload);
    return true;
  } catch (err) {
    logger.warn('shell', `${name} -> ${target} gönderilemedi`, err);
    return false;
  }
}

/** To every webview of the app. False when it could not be sent (the caller may then act on its own). */
export async function emitShell(name, payload) {
  if (!inTauri()) return false;
  try {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(name, payload);
    return true;
  } catch (err) {
    logger.warn('shell', `${name} gönderilemedi`, err);
    return false;
  }
}

/** Listens for a shell event; the returned function stops, also when called before the listener is up. */
export function listenShell(name, handler) {
  if (!inTauri()) return () => {};
  let off = null;
  let stopped = false;
  import('@tauri-apps/api/event')
    .then(({ listen }) => listen(name, (event) => handler(event.payload)))
    .then((unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    })
    .catch((err) => logger.warn('shell', `${name} dinlenemedi`, err));
  return () => {
    stopped = true;
    off?.();
    off = null;
  };
}
