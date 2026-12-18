// WebView2 memory governor. With no stream window on screen the engine still holds what the last one used (measured 2026-10-23:
// ~790 MB stayed for minutes after the window closed; `MemoryUsageTargetLevel = Low` brought the total to ~46 MB).
//
//   - no LIVE stream window and no input for IDLE_BEFORE_LOW_MS → "low" (the engine drops its caches, the OS pages the rest out);
//   - a live window appears, or the user touches the PC (pointer / key / wheel) → "normal" at once;
//   - while a stream is shown the level is NEVER lowered (that is the case the engine needs its memory for).
// The page keeps running at "low" (scripts, timers, sockets); the first interaction after it may take a moment while pages come back.
// The tray panel's own webview uses the same governor through createHiddenWebviewTrim (hidden for a minute → low, shown → normal).
// Native side: src-tauri/src/webview_memory.rs. Outside Tauri (browser, tests) every call is a no-op.

import { isFilesWindow } from '../window/filesWindow.js';
import { isUpdatesWindow } from '../window/updatesWindow.js';
import { isInPip, onPipRegistryChange } from '../window/pip/pipRegistry.js';
import { DESKTOP_HIDDEN_EVENT, DESKTOP_SHOW_EVENT } from '../flyout/protocol.js';
import { listenShell } from './tauriShell.js';
import { logger } from './logger.js';
import { inTauri } from './isTauri.js';

export const IDLE_BEFORE_LOW_MS = 20_000;
/** The tray panel: a quick reopening keeps its memory, a panel left closed gives it back. */
export const PANEL_HIDDEN_BEFORE_LOW_MS = 60_000;
const ACTIVITY_THROTTLE_MS = 1000;

/** True when something on screen in THIS webview is a running video: a stream window, a Workspace with a member on the shared display, a DeX crop of one. */
export function hasLiveStream(windows, { checkPip = inTauri() } = {}) {
  return (windows || []).some((win) => {
    if (win.minimized || win.appClosedOnPhone) return false; // minimized / closed-on-phone windows do not play
    if (checkPip && isInPip(win.id)) return false;           // rendered in its own Tauri PiP webview, not in main
    if (win.isEcoWorkspace) return (win.tasks || []).some((task) => !task.handoffToPhone);
    if (isFilesWindow(win) || isUpdatesWindow(win)) return false;   // OpenDeX's own pages: no video
    return !win.frozen && !win.handoffToPhone;
  });
}

/**
 * The decision, apart from timers and the native call (so it can be tested): `setLevel('low'|'normal')` is called only on a change.
 * @returns {{ setLive(live: boolean): void, activity(): void, level(): string, dispose(): void }}
 */
export function createMemoryGovernor({
  setLevel,
  idleMs = IDLE_BEFORE_LOW_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  let live = true;          // unknown at first: treated as busy until the store says otherwise
  let level = 'normal';
  let timer = null;

  const apply = (next, reason) => {
    if (next === level) return;
    level = next;
    logger.info('webview', 'memory_level', { level: next, reason });
    Promise.resolve(setLevel(next)).catch(() => {});
  };
  const cancel = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };
  const arm = () => {
    cancel();
    if (live) return;
    timer = setTimer(() => {
      timer = null;
      if (!live) apply('low', 'idle');
    }, idleMs);
  };

  return {
    setLive(next) {
      live = Boolean(next);
      if (live) {
        cancel();
        apply('normal', 'stream');
      } else {
        arm();
      }
    },
    activity() {
      if (level === 'low') apply('normal', 'input');
      if (!live) arm();                                      // the user is here: the idle countdown starts again
    },
    level: () => level,
    dispose: cancel,
  };
}


async function nativeSetLevel(level) {
  if (!inTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('webview_memory_level', { level });
  } catch (err) {
    // a build without the command (older shell) or WebView2 without the interface: the optimisation simply does not happen
    logger.debug('webview', 'memory level not applied', err);
  }
}

/**
 * A webview that is hidden most of the time (the tray panel, created hidden at start so a click shows it at once): its memory target
 * goes to "low" once it has stayed hidden for `idleMs`, back to "normal" the moment it is shown. Starts hidden.
 * @returns {{ shown(): void, hidden(): void, dispose(): void }}
 */
export function createHiddenWebviewTrim({ setLevel = nativeSetLevel, idleMs = PANEL_HIDDEN_BEFORE_LOW_MS, ...timers } = {}) {
  const governor = createMemoryGovernor({ setLevel, idleMs, ...timers });
  governor.setLive(false);
  return {
    shown: () => governor.setLive(true),
    hidden: () => governor.setLive(false),
    dispose: governor.dispose,
  };
}

/** Wires the governor to the window store and to the user's input. Returns the cleanup. No-op outside Tauri. */
export function installWebviewMemoryGovernor(store, { setLevel = nativeSetLevel } = {}) {
  if (!inTauri() && setLevel === nativeSetLevel) return () => {};
  const governor = createMemoryGovernor({ setLevel });
  let desktopHidden = false;
  let wasLive = null;
  const syncLive = () => {
    const live = !desktopHidden && hasLiveStream(store.getState().windows);
    if (live !== wasLive) {
      wasLive = live;
      governor.setLive(live);
    }
  };
  syncLive();
  const unsubscribe = store.subscribe(syncLive);
  const stopPip = onPipRegistryChange(syncLive);
  const stopHidden = listenShell(DESKTOP_HIDDEN_EVENT, () => {
    desktopHidden = true;
    syncLive();
  });
  const stopShow = listenShell(DESKTOP_SHOW_EVENT, () => {
    desktopHidden = false;
    syncLive();
    governor.activity();
  });

  let lastActivity = 0;
  const onActivity = () => {
    const now = Date.now();
    if (now - lastActivity < ACTIVITY_THROTTLE_MS && governor.level() === 'normal') return;
    lastActivity = now;
    governor.activity();
  };
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'];
  events.forEach((name) => window.addEventListener(name, onActivity, { capture: true, passive: true }));

  return () => {
    unsubscribe();
    stopPip();
    stopHidden();
    stopShow();
    events.forEach((name) => window.removeEventListener(name, onActivity, { capture: true }));
    governor.dispose();
  };
}
