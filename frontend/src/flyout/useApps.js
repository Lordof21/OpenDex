// The phone's app list for the panel (Apps tab and the "jump back in" tiles).
import { useEffect, useState } from 'react';
import { fetchAppList } from '../desktop/appRegistry.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';

// What makes the list worth reading again: another phone, the same phone back after a drop (the panel may have asked while it was
// away and got nothing), the phone's helper greeting again, the backend coming back, or an app installed / removed / updated.
const RELOAD_ON = new Set(['device_connected', 'device_reconnected', 'device_daemon_connected', 'device_packages_changed', '__stream_open']);
const SETTLE_MS = 1500;      // an install touches several packages in a burst; a reconnect sends several of these at once
const RETRY_MS = 4000;       // a read that failed (phone offline for a moment) is tried again, not given up on
const MAX_RETRIES = 6;

export function useApps() {
  const [apps, setApps] = useState([]);
  useEffect(() => {
    let alive = true;
    let settle = null;
    let retry = null;
    const load = (force = false, attempt = 0) => {
      clearTimeout(retry);
      fetchAppList(force ? { force: true } : undefined)
        .then((list) => { if (alive) setApps(list); })
        .catch(() => {
          if (alive && attempt < MAX_RETRIES) retry = setTimeout(() => load(true, attempt + 1), RETRY_MS);
        });
    };
    load(false);
    const stop = subscribeToBackendEvents((event) => {
      if (!RELOAD_ON.has(event.type)) return;
      clearTimeout(settle);
      settle = setTimeout(() => load(true), SETTLE_MS);
    });
    return () => {
      alive = false;
      clearTimeout(settle);
      clearTimeout(retry);
      stop();
    };
  }, []);
  return apps;
}
