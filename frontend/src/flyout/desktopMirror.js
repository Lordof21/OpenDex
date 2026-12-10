// The panel's side of the wire: its window store is a read-only copy of the main window's, and the actions the panel's
// components call (DexSettings, the window tab) are forwarded there.
import { useWindowStore } from '../window/windowStore.js';
import { useLaunchStore } from '../links/launches.js';
import { emitShell, listenShell } from '../lib/tauriShell.js';
import { COMMAND_EVENT, HELLO_EVENT, MIRRORED_ACTIONS, STATE_EVENT } from './protocol.js';

export const sendCommand = (command) => emitShell(COMMAND_EVENT, command);
export const askForState = () => emitShell(HELLO_EVENT);

export function connectDesktopMirror() {
  useWindowStore.setState(
    Object.fromEntries(MIRRORED_ACTIONS.map((name) => [name, (...args) => sendCommand({ type: 'store', name, args })])),
  );
  const stop = listenShell(STATE_EVENT, (state) => {
    useWindowStore.setState({ windows: state?.windows ?? [] });
    useLaunchStore.setState({ waiting: state?.launches?.waiting ?? [], send: state?.launches?.send ?? null });
  });
  askForState();
  return stop;
}
