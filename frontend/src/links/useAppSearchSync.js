// Keeps "the phone's apps in Windows search" true to the setting: on → the Start menu follows the phone's app list (checked when
// a phone connects and every few minutes), off → OpenDeX's entries are taken away. `enabled` undefined: the settings are not read
// yet, nothing is touched.
import { useEffect } from 'react';
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';
import { syncAppSearch } from './appLinks.js';

export const RECHECK_MS = 5 * 60_000;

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
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [enabled, connected]);
}
