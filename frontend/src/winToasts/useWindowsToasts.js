// "Phone notifications in Windows", wired up. Runs in the main window only (it lives on while the window is in the tray).
import { useEffect, useRef } from 'react';
import { api } from '../lib/api.js';
import { inTauri } from '../lib/isTauri.js';
import { openExternal } from '../lib/openExternal.js';
import { logger } from '../lib/logger.js';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';
import { replyGate } from '../devices/companionModel.js';
import { useCompanionStore } from '../devices/companionStore.js';
import { resolveAppDisplayName } from '../desktop/appRegistry.js';
import { openFromNotification } from '../flyout/desktopHost.js';
import { ensureIcon } from '../links/appLinks.js';
import { PRESENCE_EVENT } from '../presence/away.js';
import { setExternalAnnouncer, useNotificationStore } from '../state/notificationStore.js';
import { isOwnEcho } from '../state/replyDrafts.js';
import { useWindowStore } from '../window/windowStore.js';
import { t } from '../i18n/index.js';
import { getLiveSettings, updateSettings } from '../settings/liveSettings.js';
import { noteArrival } from './appTally.js';
import { createToastController } from './toastController.js';
import { belongs } from './toastModel.js';
import { choiceFor, isAllowed } from './toastRules.js';

export const TOAST_EVENT = 'opendex://toast';

async function invoke(command, args) {
  const core = await import('@tauri-apps/api/core');
  return core.invoke(command, args);
}

/** The OpenDeX windows in which the user would already be looking at this notification. */
function windowsShowing(pkg) {
  const own = useWindowStore.getState().windows.filter((w) => w.package === pkg).map((w) => `os-window-${w.id}`);
  return ['main', ...own];
}

/** An answer written on Windows. One that did not go out, or may not have, comes back to the user: OpenDeX in front, the text on its card. */
async function reply(item, text) {
  const { sendReply, showReply } = useNotificationStore.getState();
  if (!['FAILED', 'UNKNOWN'].includes(await sendReply(item.id, text, item))) return;
  showReply(item);
  await invokeShell('show_desktop');
  await invokeShell('bring_to_front', { label: 'main' });
}

/** Exported for the wiring tests: the controller with its real dependencies. */
export function controllerFor(hideContent) {
  return createToastController({
    invoke,
    now: () => Date.now(),
    prepare: (pkg) => ensureIcon(pkg),
    context: (item) => ({
      appName: resolveAppDisplayName(item.package, item.app_name),
      allowed: isAllowed(getLiveSettings(), item),
      hideContent: hideContent.current || useNotificationStore.getState().privacyMode,
      canReply: replyGate(useCompanionStore.getState().status) === 'ok',
      soundEnabled: useNotificationStore.getState().soundEnabled,
      quietIfFocused: windowsShowing(item.package),
    }),
    listNotifications: () => api.get('/api/notifications'),
    open: (item) => {
      useNotificationStore.getState().markRead(item.id);
      openFromNotification(item).catch((err) => logger.warn('wintoast', 'bildirim açılamadı', err));
    },
    // The "..." menu's "PC'de aç": the page the notification stands for, in this computer's browser. Read only once it opened.
    openOnPc: (item) => {
      openExternal(item.web_url)
        .then((opened) => {
          if (opened) useNotificationStore.getState().markRead(item.id);
          else logger.warn('wintoast', 'sayfa tarayıcıda açılamadı');
        })
        .catch((err) => logger.warn('wintoast', 'sayfa tarayıcıda açılamadı', err));
    },
    muteApp: (pkg) => {
      updateSettings(choiceFor(getLiveSettings(), pkg, 'off')).catch((err) => logger.warn('wintoast', 'uygulama seçimi kaydedilemedi', err));
    },
    dismissOnPhone: (id) => useNotificationStore.getState().removeNotification(id),
    press: (id, actionId) => useNotificationStore.getState().invokeAction(id, actionId).catch(() => {}),
    reply,
    isOwnEcho: (item) => isOwnEcho(useNotificationStore.getState().drafts[item.id], item),
    answerCall: (id, action) => api.post('/api/notifications/call', { id, action }),
    callFailed: (item) => {
      invoke('win_toast_show', {
        spec: {
          id: `${item.id}-failed`,
          package: item.package,
          appName: resolveAppDisplayName(item.package, item.app_name),
          title: t('wintoast.call_failed'),
          body: t('wintoast.call_failed_body'),
          popup: true,
        },
      }).catch(() => {});
    },
    onError: (what, err) => logger.warn('wintoast', what, err),
  });
}

/** One for each new message or notice; a download that goes on and a song are none. */
function count(event) {
  const item = event.payload;
  if (event.type === 'notification_received' && item?.fresh && !item.progress && belongs(item)) noteArrival(item.package);
}

/** `enabled` undefined: the settings are not read yet, nothing is touched. `rules`: changes when the user lets other apps through. */
export function useWindowsToasts(ready, enabled, hideContent, rules = '') {
  const running = useRef(null);
  const hide = useRef(hideContent);
  hide.current = Boolean(hideContent);
  const active = Boolean(ready && enabled && inTauri());

  useEffect(() => {
    if (!active) return undefined;
    const controller = controllerFor(hide);
    running.current = controller;
    // With Windows announcing a notification, OpenDeX's own chime would be the second sound for one message.
    let windowsOn = false;
    const readSwitch = () => {
      invoke('win_toasts_enabled').then((on) => { windowsOn = Boolean(on); }).catch(() => {});
    };
    readSwitch();
    window.addEventListener('focus', readSwitch);
    setExternalAnnouncer(() => windowsOn && !document.hasFocus());
    const stops = [
      subscribeToBackendEvents((event) => {
        count(event);
        controller.onBackendEvent(event);
      }),
      listenShell(TOAST_EVENT, (payload) => controller.onShellEvent(payload || {})),
      listenShell(PRESENCE_EVENT, (report) => controller.onPresence(report || {})),
    ];
    controller.sync(); // switched on, or the page is new: what the phone already shows
    return () => {
      stops.forEach((stop) => stop());
      window.removeEventListener('focus', readSwitch);
      setExternalAnnouncer(null);
      running.current = null;
      controller.clearAll(); // switched off (or the page is going): nothing of ours stays behind
      controller.dispose();
    };
  }, [active]);

  const known = useRef(rules);
  useEffect(() => {
    if (known.current === rules) return;
    known.current = rules;
    running.current?.retune();
  }, [rules]);
}
