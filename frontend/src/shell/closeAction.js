// What the X of the DeX desktop does: 'tray' (OpenDeX goes on in the tray), 'quit' (it closes; the icon
// stays), or 'ask' (nobody has chosen yet). The shell
// decides at the moment of the click (src-tauri/desktop.rs), so it is told whenever the choice is known or changes. The tray
// panel is another webview with the same storage: the `storage` event keeps the two in step.
import { create } from 'zustand';
import { invokeShell } from '../lib/tauriShell.js';

export const CLOSE_ACTION_KEY = 'opendex-close-action';
const LEGACY_KEY = 'opendex-quit-on-close';   // "1" / "0", written by the tray panel's switch before there was a question
export const CLOSE_ACTIONS = ['ask', 'tray', 'quit'];

export function readCloseAction() {
  try {
    const saved = window.localStorage.getItem(CLOSE_ACTION_KEY);
    if (CLOSE_ACTIONS.includes(saved)) return saved;
    const legacy = window.localStorage.getItem(LEGACY_KEY);
    return legacy === '1' ? 'quit' : legacy === '0' ? 'tray' : 'ask';
  } catch {
    return 'ask';
  }
}

export const useCloseAction = create((set, get) => ({
  action: readCloseAction(),
  asking: false,
  choose(action) {
    try { window.localStorage.setItem(CLOSE_ACTION_KEY, action); } catch { /* no storage: for this session only */ }
    set({ action });
    invokeShell('set_close_action', { action });
  },
  /** The shell was clicked away and does not know what that means yet. */
  ask() {
    invokeShell('close_ack');
    set({ asking: true });
  },
  answer(action, remember) {
    set({ asking: false });
    if (!action) return;                       // Esc: the window stays
    if (remember) get().choose(action);
    if (action === 'quit') invokeShell('quit_app', { standby: true });
    else invokeShell('hide_desktop');
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === CLOSE_ACTION_KEY) useCloseAction.setState({ action: readCloseAction() });
  });
}
