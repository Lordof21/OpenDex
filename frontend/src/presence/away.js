// Nobody at the PC (locked, asleep) or the panic key (src-tauri/presence.rs): the PC goes quiet and the windows' pictures
// pause until the user is back. Runs in the main window, which owns the audio.
import { useEffect } from 'react';
import { api } from '../lib/api.js';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { logger } from '../lib/logger.js';
import { inTauri } from '../lib/isTauri.js';
import { appAudioMixer } from '../media/appAudioMixer.js';
import { sessionAudioPlayer } from '../media/audioPlayer.js';
import { getLiveSettings } from '../settings/liveSettings.js';
import { useSystemStore } from '../state/systemStore.js';
import { t } from '../i18n/index.js';

export const PRESENCE_EVENT = 'opendex://presence';
export const DEFAULT_PANIC_HOTKEY = 'ctrl_alt_shift_h';

let paused = false;
let before = null; // what was muted before the pause, to put back exactly that

/** `{ away, panic }` from the shell. Locking pauses only when the setting says so; the panic key always does. */
export function applyPresence({ away, panic }, settings = getLiveSettings()) {
  const next = Boolean(panic || (away && settings?.pause_when_locked !== false));
  if (next === paused) return;
  paused = next;
  if (paused) {
    before = { mixer: appAudioMixer.masterMuted, session: Boolean(sessionAudioPlayer?.muted) };
    appAudioMixer.setMasterMuted(true);
    sessionAudioPlayer?.setMuted(true);
  } else {
    appAudioMixer.setMasterMuted(before?.mixer ?? false);
    sessionAudioPlayer?.setMuted(before?.session ?? false);
  }
  api.post('/api/system/away', { away: paused }).catch((err) => logger.warn('presence', 'akış duraklatılamadı', err));
}

export function useAway(ready, panicHotkey) {
  useEffect(() => {
    if (!ready || !inTauri()) return undefined;
    // A page that was reloaded while away must not leave the backend paused.
    api.post('/api/system/away', { away: false }).catch(() => {});
    return listenShell(PRESENCE_EVENT, (report) => applyPresence(report || {}));
  }, [ready]);

  useEffect(() => {
    if (!ready || !inTauri()) return;
    const combo = panicHotkey || DEFAULT_PANIC_HOTKEY;
    invokeShell('set_panic_hotkey', { combo }).then((ok) => {
      if (ok === false) useSystemStore.getState().pushToast(t('presence.hotkey_taken'), { tone: 'warning' });
    });
  }, [ready, panicHotkey]);
}
