// Talking to the desktop shell and to the app's other webviews. Outside Tauri every call is a quiet no-op.
import { inTauri } from './isTauri.js';
import { logger } from './logger.js';

/** Is this page the tray quick panel (`/?flyout=1`)? It mirrors the main window and must not act as a second desktop. */
export const isFlyoutWebview = () =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('flyout');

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
