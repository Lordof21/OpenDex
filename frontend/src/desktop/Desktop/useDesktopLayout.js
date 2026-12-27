import React, { useState, useEffect, useRef, useCallback } from 'react';

import { DEFAULT_FALLBACK_APPS, fetchAppList, refreshAppList } from '../appRegistry.js';
import { useDeviceData } from '../useDeviceData.js';
import { getAppLayout, saveAppLayout } from '../../settings/settingsApi.js';
import { t } from '../../i18n/index.js';
import { CELLS, buildDefaultSlots, folderToEntry, foldersFromLayout, layoutSignature, restoreMissingBuiltins } from './layout.js';

/** The app list, the slot layout and the user's folders: read from the backend, kept in refs for async saves, written back. */
export function useDesktopLayout(pushToast) {
  const [apps, setApps] = useState([]);
  const appsRef = useRef([]);          // newest values for persistLayout (a callback closed over state saved a stale app list)
  const layoutRef = useRef({});
  const customRef = useRef([]);
  const hydratedRef = useRef(false);   // the saved layout has been read: from here on every change is saved
  const saveChainRef = useRef(Promise.resolve());
  const lastSavedRef = useRef('');     // what the backend already has (skips a save that would change nothing)
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const [iconEpoch, setIconEpoch] = useState(0);   // bumped by "Yenile": every icon asks again (one that failed shows its letter until then)

  // Desktop slots & layout: cell -> app.package or customId
  const [layout, setLayout] = useState({});
  const [custom, setCustom] = useState(() => {
    try {
      const saved = window.localStorage.getItem('opendex_custom_icons');
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed.map((item) => ({
          ...item,
          type: item.type || 'folder',
          appIds: Array.isArray(item.appIds) ? item.appIds : [],
        }));
      }
      return [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('opendex_custom_icons', JSON.stringify(custom));
    } catch {}
  }, [custom]);

  // Load app list and persisted layout
  // Resolves true when the list and the saved layout were read (the manual refresh reports a failure; useDeviceData retries).
  const load = useCallback(async ({ force = false } = {}) => {
    setLoading(true);
    try {
      // An unreadable layout (no phone bound yet, backend still starting) must NOT look like "nothing saved": the desktop used to take
      // that for a first run, build the default layout and save it over the user's real one. A failure here goes to the retry below.
      const [list, savedLayout] = await Promise.all([fetchAppList({ force }), getAppLayout()]);
      setApps(list);
      appsRef.current = list;

      // Determine initial slot arrangement
      const layoutObj = {};
      const occupied = new Set();
      const hidden = new Set();

      if (Array.isArray(savedLayout) && savedLayout.length > 0) {
        for (const entry of savedLayout) {
          if (entry.hidden) {
            hidden.add(entry.package);
          } else if (typeof entry.position === 'number' && entry.position >= 0 && entry.position < CELLS) {
            layoutObj[entry.position] = entry.package;
            occupied.add(entry.position);
          }
        }
      }

      // The user's folders live in the same saved layout (entries with `custom`): what the backend has wins.
      const savedFolders = foldersFromLayout(savedLayout);
      let folders = savedFolders;
      if (savedFolders.length === 0) {
        // Folders kept only in this browser's storage (before they were saved with the layout) are carried over once.
        try {
          const savedCustom = window.localStorage.getItem('opendex_custom_icons');
          const customItems = savedCustom ? JSON.parse(savedCustom) : [];
          const savedCustomSlots = window.localStorage.getItem('opendex_custom_slots');
          const customSlots = savedCustomSlots ? JSON.parse(savedCustomSlots) : {};
          folders = customItems.map((item) => ({ ...item, type: item.type || 'folder', appIds: Array.isArray(item.appIds) ? item.appIds : [] }));
          for (const [cell, id] of Object.entries(customSlots)) {
            const numCell = Number(cell);
            if (!layoutObj[numCell] && folders.some((c) => c.id === id)) {
              layoutObj[numCell] = id;
              occupied.add(numCell);
            }
          }
        } catch {}
      }
      customRef.current = folders;
      setCustom(folders);

      // Only a layout that was NEVER saved starts from the curated essentials (Windows / DeX style). A saved one is the user's, whatever
      // its size — an emptied desktop stays empty and one with more than twenty icons stays as it is (it used to be reset to the defaults).
      if (!Array.isArray(savedLayout) || savedLayout.length === 0) {
        const initial = buildDefaultSlots(list);
        setLayout(initial);
        persistLayout(initial, folders, list);
      } else {
        // OpenDeX's own icons that are in the saved layout NOWHERE (not even hidden) were wiped by an old refresh that took them for
        // uninstalled phone apps: they come back at their default cell (or the first free one).
        const restored = restoreMissingBuiltins(layoutObj, savedLayout);
        setLayout(restored);
        layoutRef.current = restored;
        lastSavedRef.current = layoutSignature(layoutObj, folders);
        if (restored !== layoutObj) persistLayout(restored, folders, list);
      }
      hydratedRef.current = true;
      return true;
    } catch (err) {
      console.warn('Desktop load error:', err);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useDeviceData(load);

  // Persist layout changes
  const persistLayout = useCallback(
    async (nextLayout, nextCustom = customRef.current, appList = appsRef.current) => {
      setLayout(nextLayout);
      layoutRef.current = nextLayout;

      // Extract custom vs app placements
      const customSlots = {};
      const backendArray = [];
      const folderById = new Map((nextCustom || []).map((item) => [item.id, item]));

      for (const [cellStr, id] of Object.entries(nextLayout)) {
        const cell = Number(cellStr);
        if (id.startsWith('custom-')) {
          customSlots[cell] = id;
          const item = folderById.get(id);
          if (item) backendArray.push({ package: id, position: cell, hidden: false, custom: folderToEntry(item) });
        } else {
          backendArray.push({ package: id, position: cell, hidden: false });
        }
      }

      // Folders that are not on a cell (taken off the desktop but not deleted) are kept as hidden entries
      for (const item of nextCustom || []) {
        if (!backendArray.some((e) => e.package === item.id)) {
          backendArray.push({ package: item.id, position: 999, hidden: true, custom: folderToEntry(item) });
        }
      }

      // Include hidden apps in backend layout
      const visibleSet = new Set(backendArray.map((e) => e.package));
      for (const app of (appList.length > 0 ? appList : DEFAULT_FALLBACK_APPS)) {
        if (!visibleSet.has(app.package)) {
          backendArray.push({ package: app.package, position: 999, hidden: true });
        }
      }

      try {
        window.localStorage.setItem('opendex_custom_slots', JSON.stringify(customSlots));
        // One save at a time, in the order they were asked: two quick changes must not reach the backend swapped.
        const turn = saveChainRef.current.then(() => saveAppLayout(backendArray));
        saveChainRef.current = turn.catch(() => {});
        await turn;
        lastSavedRef.current = layoutSignature(nextLayout, nextCustom);
      } catch (err) {
        // The icons stay where they were put on this screen, and go back at the next start: that must not come as a surprise.
        pushToast?.(t('desktop.yerlesim_kaydedilemedi', { value: err?.message || t('common.bilinmeyen_hata') }), { tone: 'error' });
      }
    },
    [pushToast]
  );

  // A change to the folders themselves (rename, an app added to / taken out of one) is saved with the layout too.
  useEffect(() => {
    customRef.current = custom;
    if (!hydratedRef.current) return;
    if (lastSavedRef.current === layoutSignature(layoutRef.current, custom)) return;
    persistLayout(layoutRef.current, custom);
  }, [custom, persistLayout]);

  // App resolver: maps ID to either custom item or Android app object
  const resolve = useCallback(
    (id) => {
      if (!id) return null;
      if (id.startsWith('custom-')) {
        const item = custom.find((entry) => entry.id === id);
        return item
          ? {
              kind: 'custom',
              id,
              name: item.name,
              type: item.type || 'folder',
              appIds: Array.isArray(item.appIds) ? item.appIds : [],
            }
          : null;
      }
      const app =
        apps.find((item) => item.package === id) ||
        DEFAULT_FALLBACK_APPS.find((item) => item.package === id);
      return app ? { kind: 'app', id, app, name: app.display_name } : null;
    },
    [apps, custom]
  );

  // "Yenile" (right-click menu, Ctrl+R): reads the app list and the saved layout again and makes every icon load afresh. It never touches
  // the layout itself (it used to be a dead "reset to defaults"): for the times a load came up incomplete (phone late, an icon that failed).
  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      try { await refreshAppList(); } catch { /* phone unreachable: the backend's own list is still re-read below */ }
      const ok = await load({ force: true });
      setIconEpoch(Date.now());
      if (!ok) pushToast(t('desktop.yenileme_hatasi_value', { value: t('common.cihaz_bagli_degil') }));
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [load, pushToast]);

  return { apps, appsRef, layout, custom, setCustom, loading, refreshing, iconEpoch, persistLayout, resolve, refresh };
}
