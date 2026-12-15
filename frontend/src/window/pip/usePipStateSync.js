// The popped-out window's side of the two-way state bridge (usePipHost.js is the main window's side). This page draws from its
// OWN store: what its Hub changes is reported to the main window, and what the main window changes (tray panel, taskbar) is
// taken over here. Each side remembers what the other already knows, so nothing bounces back and forth.
import { useEffect, useRef } from 'react';
import { listenPipState, pickPipState, sendPipCommand } from './pipBridge.js';
import { useWindowStore } from '../windowStore.js';

/** `onRemote(before, after)`: what the OS window itself has to do about a change from the main window. */
export function usePipStateSync({ winId, win, onRemote }) {
  const synced = win ? JSON.stringify(pickPipState(win)) : null;
  const known = useRef(null);
  useEffect(() => {
    if (synced === null) return;
    if (known.current === null) {
      // Loaded: ask for the state as it is now — it may have changed while this page was starting.
      known.current = synced;
      sendPipCommand({ winId, name: 'hello' });
      return;
    }
    if (known.current === synced) return;
    known.current = synced;
    sendPipCommand({ winId, name: 'state', state: JSON.parse(synced) });
  }, [synced, winId]);

  const remote = useRef(onRemote);
  remote.current = onRemote;
  useEffect(() => listenPipState((message) => {
    if (message?.winId !== winId) return;
    const before = useWindowStore.getState().windows.find((w) => w.id === winId);
    if (!before) return;
    const after = { ...before, ...pickPipState(message.state) };
    known.current = JSON.stringify(pickPipState(after));
    useWindowStore.setState((s) => ({ windows: s.windows.map((w) => (w.id === winId ? after : w)) }));
    remote.current?.(before, after);
  }), [winId]);
}
