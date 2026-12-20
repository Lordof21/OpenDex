// Keeps "the phone's apps in Windows search" true to the setting: on → the Start menu follows the phone's app list (checked when
// a phone connects and whenever the phone says its apps changed), off → OpenDeX's entries are taken away. `enabled` undefined: the settings are not read
// yet, nothing is touched.
import { useEffect } from 'react';
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';
import { syncAppSearch } from './appLinks.js';

// The phone pushes `device_packages_changed`; this is only the net for a push that never came (an old daemon, a lost event).
// With a pushing phone the backend answers from its cache, so even this costs the phone nothing.
export const RECHECK_MS = 30 * 60_000;

export function useAppSearchSync(enabled, connected) {
  useEffect(() => {
    if (enabled === undefined) return undefined;
    if (!enabled) {
      syncAppSearch([]).catch((err) => logger.warn('links', 'arama kayıtları kaldırılamadı', err));
      return undefined;
    }
    if (!connected) return undefined;               // the entries stay while the phone is away
    let stale = false;
    const run = async () => {
      try {
        const apps = await api.get('/api/apps');
        if (stale || !Array.isArray(apps) || apps.length === 0) return;   // an empty answer is not "the phone has no apps"
        await syncAppSearch(apps);
      } catch (err) {
        logger.warn('links', 'arama kayıtları yazılamadı', err);
      }
    };
    run();
    const timer = setInterval(run, RECHECK_MS);
    let settle = null;
    const unsubscribe = subscribeToBackendEvents((event) => {
      // Also when the phone's helper (re)connects: an app installed while the phone was away raises no event, and the backend drops its
      // list at that moment — this reads the fresh one.
      if (event.type !== 'device_packages_changed' && event.type !== 'device_daemon_connected') return;
      clearTimeout(settle);                      // an update touches several packages in a burst: one read after it
      settle = setTimeout(run, 2000);
    });
    return () => {
      stale = true;
      clearInterval(timer);
      clearTimeout(settle);
      unsubscribe();
    };
  }, [enabled, connected]);
}
