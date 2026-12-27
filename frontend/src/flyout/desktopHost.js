// The main window's side of the tray panel: publishes its windows and runs the panel's commands through the same store
// actions a click on the desktop uses. Window logic lives only here.
import { useEffect } from 'react';
import { useSystemStore } from '../state/systemStore.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { usePortExitStore } from '../devices/wifiSafety/portExitStore.js';
import { connectLaunches, dropWaiting, useLaunchStore } from '../links/launches.js';
import { connectTaskbar } from '../links/taskbar.js';
import { useWindowStore } from '../window/windowStore.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { routeNotificationToWindow } from '../window/useNotificationWindowRouting.js';
import { isCropWindow } from '../window/cropWindow.js';
import { openOpenDexSettings } from '../settings/SettingsPanel.jsx';
import { emitToShell, invokeShell, listenShell } from '../lib/tauriShell.js';
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { useCloseAction } from '../shell/closeAction.js';
import { sendShellTexts } from '../shell/shellTexts.js';
import { t } from '../i18n/index.js';
import { zoomFactor } from '../shell/interfaceSize.js';
import {
  CLOSE_REQUEST_EVENT,
  COMMAND_EVENT,
  DESKTOP_HIDDEN_EVENT,
  DESKTOP_SHOW_EVENT,
  HELLO_EVENT,
  MIRRORED_ACTIONS,
  PANEL_HIDDEN_EVENT,
  QUIT_REQUEST_EVENT,
  STATE_EVENT,
} from './protocol.js';

const PUBLISH_DELAY_MS = 120;
const osWindowLabel = (id) => `os-window-${id}`;     // window/titlebar/useOsWindowController.js
/** How long a requested app window is waited for (its phone stream starts first), and how often it is looked for. */
const WINDOW_WAIT_MS = 30_000;
const WINDOW_POLL_MS = 150;
/** And how long one that was still opening when the desktop came back is waited for, to be closed. */
const RETURN_WAIT_MS = 3000;

/** The popped-out OS window of an app window, or null. */
async function osWindowOf(id) {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  return WebviewWindow.getByLabel(osWindowLabel(id));
}

/** Puts the app's OS window in front once it exists: it is made seconds after the click that asked for it, and would
 *  otherwise open behind the program the user is in (desktop.rs, bring_to_front). Once — never again afterwards. */
async function frontWhenThere(id) {
  for (let waited = 0; waited <= WINDOW_WAIT_MS; waited += WINDOW_POLL_MS) {
    if (await osWindowOf(id)) return invokeShell('bring_to_front', { label: osWindowLabel(id) });
    await new Promise((resolve) => setTimeout(resolve, WINDOW_POLL_MS));
  }
  return undefined;
}

const patchWindow = (id, patch) =>
  useWindowStore.setState((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));

/** Brings an app window in front of the user: its own OS window, the desktop if it is on screen, else it pops out. */
async function reveal(id) {
  const own = await osWindowOf(id);
  if (own) {
    await own.unminimize();
    await own.setFocus();
    await invokeShell('bring_to_front', { label: osWindowLabel(id) });
    return;
  }
  const desktop = await invokeShell('desktop_visible');
  if (desktop) {
    await invokeShell('show_desktop');
    await invokeShell('bring_to_front', { label: 'main' });
  } else {
    patchWindow(id, { popOutRequested: true });               // WindowFrame opens the OS window, centred
    frontWhenThere(id).catch((err) => logger.warn('flyout', 'pencere öne alınamadı', err));
  }
  const win = useWindowStore.getState().windows.find((w) => w.id === id);
  if (win?.minimized) await useWindowStore.getState().restoreWindow(id);
  useWindowStore.getState().focusWindow(id);
}

/** What a Windows shortcut asks for: the app in its own window, whether or not the DeX desktop is on screen. */
async function popOut(id) {
  const win = useWindowStore.getState().windows.find((w) => w.id === id);
  // No window of its own to give (a crop of the workspace, the shared workspace), or it has one already: show it where it is.
  if (!win || win.isEcoWorkspace || isCropWindow(win) || (await osWindowOf(id))) return reveal(id);
  patchWindow(id, { popOutRequested: true });
  frontWhenThere(id).catch((err) => logger.warn('flyout', 'pencere öne alınamadı', err));
  if (win.minimized) await useWindowStore.getState().restoreWindow(id);
  return useWindowStore.getState().focusWindow(id);
}

export async function open(app, where, options) {
  const store = () => useWindowStore.getState();
  let win = store().windows.find((w) => w.package === app.package);
  if (!win) {
    await store().openWindow(app, options);
    win = store().windows.find((w) => w.package === app.package);
    if (!win) return;                                          // refused: the store already told why
  }
  if (where === 'phone') await store().handoffWindowToPhone(win.id);
  else if (win.handoffToPhone) await store().reclaimWindow(win.id);
  if (where === 'window') await popOut(win.id);
  else if (where !== 'phone') await reveal(win.id);
}

/** A click on a phone notification in Windows: the app comes up where OpenDeX is being used now (the DeX desktop if it is on
 *  screen, its own window otherwise) and then goes to the message, as a tap in OpenDeX's notification center does. */
export async function openFromNotification(item) {
  const desktop = await invokeShell('desktop_visible');
  if (desktop) {
    await invokeShell('show_desktop');
    await invokeShell('bring_to_front', { label: 'main' });
  }
  const id = await routeNotificationToWindow(item);
  if (id && !desktop) await popOut(id);
  await useNotificationStore.getState().openNotificationItem(item);
}

// Entering and leaving DeX move the windows between the desktop and their own OS windows. It is only a change of where the picture
// is drawn: nothing is resized on the phone, the receiving window adapts (pipInitialSize, pip/adoptStream.js).
let onDesktop = true;
/** Windows minimised on leaving because they have no OS window of their own (the Workspace container): restored on entering. */
const parked = new Set();

/** Asked to open their own OS window on leaving. One takes a moment to exist: entering again within it must still find it. */
const sentOut = new Set();

async function closeWhenThere(id) {
  for (let waited = 0; waited <= RETURN_WAIT_MS && onDesktop; waited += WINDOW_POLL_MS) {
    const own = await osWindowOf(id);
    if (own) return own.close();
    await new Promise((resolve) => setTimeout(resolve, WINDOW_POLL_MS));
  }
  return undefined;
}

/** Where the desktop's top-left corner is on the screen (CSS px), so a window can open where it was. */
async function desktopOrigin() {
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const main = getCurrentWebviewWindow();
  const [position, scale] = await Promise.all([main.innerPosition(), main.scaleFactor()]);
  return { x: position.x / scale, y: position.y / scale };
}

async function leaveDesktop() {
  onDesktop = false;
  const origin = await desktopOrigin().catch(() => null);
  for (const win of useWindowStore.getState().windows) {
    // Minimised stays minimised, a window on the phone stays there, a crop belongs to the workspace it is cut from.
    if (onDesktop) return;                            // shown again meanwhile
    if (win.minimized || win.handoffToPhone || isCropWindow(win) || (await osWindowOf(win.id))) continue;
    if (win.isEcoWorkspace) {
      parked.add(win.id);
      await useWindowStore.getState().minimizeWindow(win.id);
      continue;
    }
    sentOut.add(win.id);
    const filled = win.maximized || win.fullscreen;   // its x / y are the box it restores to, not where it is
    patchWindow(win.id, {
      popOutRequested: origin ? { x: origin.x + (filled ? 0 : win.x * zoomFactor()), y: origin.y + (filled ? 0 : win.y * zoomFactor()), focus: false } : true,
    });
  }
}

async function enterDesktop() {
  if (onDesktop) return;
  onDesktop = true;
  for (const win of useWindowStore.getState().windows) {
    if (win.popOutRequested) patchWindow(win.id, { popOutRequested: false });
    const own = await osWindowOf(win.id);
    if (own) own.close();
    else if (sentOut.has(win.id)) closeWhenThere(win.id).catch((err) => logger.warn('flyout', 'pencere geri alınamadı', err));
  }
  sentOut.clear();
  for (const id of parked) await useWindowStore.getState().restoreWindow(id);
  parked.clear();
}

/** Quitting: the shell waits for this page, which first lets the user decide about the open 5555 port. */
export async function answerQuit() {
  await invokeShell('quit_ack');
  let revealed = false;
  const reveal = async () => {
    if (await invokeShell('desktop_visible')) return;
    revealed = true;
    await invokeShell('reveal_for_question', { visible: true });
  };
  if (await usePortExitStore.getState().ask({ reveal })) return invokeShell('finish_quit');
  await invokeShell('cancel_quit');
  if (revealed) await invokeShell('reveal_for_question', { visible: false });
  return undefined;
}

export async function runCommand(command) {
  // Every case is async-safe: the caller only logs failures.
  switch (command?.type) {
    case 'open':
      return open(command.app, command.where, command.options);
    case 'reveal':
      return reveal(command.id);
    case 'dropWaiting':
      return dropWaiting(command.package);
    case 'enterDesktop':
      return invokeShell('show_desktop');                      // the windows come back on DESKTOP_SHOW_EVENT, however it is shown
    case 'pin': {
      useWindowStore.getState().togglePinWindow(command.id);
      const pinned = Boolean(useWindowStore.getState().windows.find((w) => w.id === command.id)?.pinned);
      return (await osWindowOf(command.id))?.setAlwaysOnTop(pinned);
    }
    case 'openOnDesktop': {                                     // OpenDeX's own apps (Files, Updates)
      // With the DeX desktop on screen they open there; in window mode they get their own window, the desktop stays away.
      const windowMode = (await invokeShell('desktop_visible')) === false;
      if (!windowMode) await invokeShell('show_desktop');
      await useWindowStore.getState().openWindow({ package: command.package });
      const win = windowMode && useWindowStore.getState().windows.find((w) => w.package === command.package);
      return win ? popOut(win.id) : undefined;
    }
    case 'connect':
      await invokeShell('show_desktop');
      return useDeviceHubStore.getState().openConnectDialog(command.mode);
    case 'store': {
      if (!MIRRORED_ACTIONS.includes(command.name)) return undefined;
      return useWindowStore.getState()[command.name](...(command.args || []));
    }
    default:
      return undefined;
  }
}

export function useDesktopHost(ready) {
  useEffect(() => {
    if (!ready || !inTauri()) return undefined;
    let timer = null;
    let flyoutVisible = false;
    let lastPayloadKey = null;
    const publish = () => {
      timer = null;
      if (!flyoutVisible) return;
      // Plain data only; strip volatile `fps` telemetry so 1 Hz updates do not churn IPC/React while open.
      const windows = useWindowStore.getState().windows.map(({ fps, ...rest }) => rest);
      const launches = useLaunchStore.getState();
      const serialized = JSON.stringify({ windows, launches });
      if (serialized === lastPayloadKey) return;
      lastPayloadKey = serialized;
      emitToShell('flyout', STATE_EVENT, JSON.parse(serialized));
    };
    const publishSoon = () => {
      if (!flyoutVisible) return;
      timer ??= setTimeout(publish, PUBLISH_DELAY_MS);
    };
    // Started from an app shortcut the desktop is hidden from the first moment: app windows then open on their own.
    invokeShell('desktop_visible').then((visible) => {
      if (visible === false) onDesktop = false;
    });
    let note;
    const tellTray = ({ connectionState, activeDevice }) => {
      const name = connectionState === 'connected' && (activeDevice?.alias || activeDevice?.model);
      const next = name ? t('shell.remote_connected', { name: name.replaceAll('_', ' ') }) : null;
      if (next !== note) invokeShell('set_tray_note', { note: note = next });
    };
    tellTray(useSystemStore.getState());
    const stops = [
      useSystemStore.subscribe(tellTray),
      connectLaunches(open),
      connectTaskbar(),
      useLaunchStore.subscribe(publishSoon),
      useWindowStore.subscribe((state, previous) => {
        if (state.windows !== previous.windows) publishSoon();
      }),
      listenShell(HELLO_EVENT, () => {
        flyoutVisible = true;
        lastPayloadKey = null;
        publishSoon();
      }),
      listenShell(PANEL_HIDDEN_EVENT, () => {
        flyoutVisible = false;
        clearTimeout(timer);
        timer = null;
      }),
      listenShell(QUIT_REQUEST_EVENT, () => answerQuit().catch((err) => logger.warn('flyout', 'çıkış sorusu', err))),
      listenShell(CLOSE_REQUEST_EVENT, () => useCloseAction.getState().ask()),
      listenShell(COMMAND_EVENT, (command) => {
        runCommand(command)?.catch((err) => logger.warn('flyout', `komut başarısız: ${command?.type}`, err));
      }),
      listenShell(DESKTOP_HIDDEN_EVENT, () => leaveDesktop().catch((err) => logger.warn('flyout', 'pencereler ayrılamadı', err))),
      listenShell(DESKTOP_SHOW_EVENT, (view) => {
        enterDesktop().catch((err) => logger.warn('flyout', 'pencereler geri alınamadı', err));
        if (view !== 'settings') return;
        useSystemStore.getState().openSettings();
        openOpenDexSettings();
      }),
    ];
    invokeShell('set_close_action', { action: useCloseAction.getState().action });
    sendShellTexts();
    publishSoon();
    return () => {
      clearTimeout(timer);
      stops.forEach((stop) => stop());
    };
  }, [ready]);
}
