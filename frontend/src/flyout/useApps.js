// The phone's app list for the panel (Apps tab and the "jump back in" tiles).
import { useEffect, useState } from 'react';
import { fetchAppList } from '../desktop/appRegistry.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';

export function useApps() {
  const [apps, setApps] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => fetchAppList({ force: true }).then((list) => alive && setApps(list)).catch(() => {});
    load();
    // A new phone, or the backend coming back: the list may be another one.
    const stop = subscribeToBackendEvents((event) => {
      if (event.type === 'device_connected' || event.type === '__stream_open') load();
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return apps;
}
