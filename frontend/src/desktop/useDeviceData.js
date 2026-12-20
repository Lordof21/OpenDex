// Loading what only a bound phone can answer (the app list, the saved desktop). The page says "connected" while the backend is
// still binding, so a first request can be refused: it is asked again with growing pauses, and always once more when the backend
// reports the phone ready (`device_connected`) — otherwise the desktop stayed empty until a reload.
import { useEffect } from 'react';
import { subscribeToBackendEvents } from '../events/eventStream.js';
import { useSystemStore } from '../state/systemStore.js';

export const RETRY_MS = [1000, 2500, 5000, 10000];

/**
 * @param {(options?: {force?: boolean}) => Promise<boolean>} load  resolves true when it got what it needed; must be stable
 */
export function useDeviceData(load) {
  const connected = useSystemStore((s) => s.connectionState === 'connected');

  useEffect(() => {
    let alive = true;
    let timer = null;
    let attempt = 0;
    const run = async (options) => {
      clearTimeout(timer);
      const ok = await load(options);
      if (!alive || ok) return;
      // With no phone one more try is enough: its arrival asks again by itself.
      if (attempt >= (connected ? RETRY_MS.length : 1)) return;
      clearTimeout(timer);
      timer = setTimeout(run, RETRY_MS[attempt++]);
    };
    run();
    let settle = null;
    const stop = subscribeToBackendEvents((event) => {
      if (event.type === 'device_connected') {
        attempt = 0;
        run({ force: true });               // the phone is ready now, and it may be another phone
      } else if (event.type === 'device_reconnected' || event.type === 'device_packages_changed') {
        // The same phone back after a drop (a read made while it was away got nothing), or an app installed / removed / updated: a
        // burst of these is one read.
        clearTimeout(settle);
        settle = setTimeout(() => { attempt = 0; run({ force: true }); }, 1500);
      }
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(settle);
      stop();
    };
  }, [connected, load]);
}
