// OpenDeX Desktop Home Screen — Ported from Smooth Resize Studio & Desktop Icon Grid
// Complete with 17x7 slot grid, multi-wallpaper engine, dynamic scaling, custom folder icons,
// drag-and-drop rearrangement, floating status badge, and desktop/icon context menus.

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Edit2,
  Grid2x2,
  Image as ImageIcon,
  LayoutGrid,
  MonitorCog,
  Moon,
  Plus,
  RotateCcw,
  Shuffle,
  Sun,
  Trash2,
  Play,
  RefreshCw,
  EyeOff,
  SlidersHorizontal,
  Smartphone,
  AppWindow,
  Search,
  X,
} from 'lucide-react';

import AppIcon from '../ui/AppIcon.jsx';
import Button from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { MenuItem, MenuLabel, MenuSeparator, MenuSurface } from '../ui/Menu.jsx';
import DesktopLoadingSkeleton from './DesktopLoadingSkeleton.jsx';
import { useIconDrag } from './useIconDrag.js';
import ManageIconsDialog from './ManageIconsDialog.jsx';
import WallpaperDialog from './wallpaper/WallpaperDialog.jsx';
import { useWallpaper } from './wallpaper/useWallpaper.js';
import { useWallpaperStore } from './wallpaper/wallpaperStore.js';
import { desktopStats } from './manageIcons.js';
import { BUILTIN_SYSTEM_APPS, DEFAULT_FALLBACK_APPS, fetchAppList, refreshAppList } from './appRegistry.js';
import { useDeviceData } from './useDeviceData.js';
import { getAppLayout, saveAppLayout } from '../settings/settingsApi.js';
import { useWindowStore } from '../window/windowStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { useTheme } from '../state/ThemeContext.jsx';
import { openOpenDexSettings } from '../settings/SettingsPanel.jsx';
import { cn } from '../lib/utils.js';
import { api } from '../lib/api.js';
import { t } from '../i18n/index.js';
import { isImeKey } from '../lib/ime.js';

/** A folder as the backend stores it (`custom` on a layout entry) <-> as the desktop uses it. */
const folderToEntry = (item) => ({ name: item.name || '', type: item.type || 'folder', app_ids: Array.isArray(item.appIds) ? item.appIds : [] });
export function foldersFromLayout(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => entry?.custom && typeof entry.package === 'string' && entry.package.startsWith('custom-'))
    .map((entry) => ({
      id: entry.package,
      name: entry.custom.name || '',
      type: entry.custom.type || 'folder',
      appIds: Array.isArray(entry.custom.app_ids) ? entry.custom.app_ids : [],
    }));
}
const layoutSignature = (layout, folders) => JSON.stringify([layout, (folders || []).map((f) => [f.id, f.name, f.type, f.appIds])]);

export const COLUMNS = 17;
export const ROWS = 7;
export const CELLS = COLUMNS * ROWS; // 119 slots

const SCALE_LABEL = {
  small: t('desktop.kucuk'),
  medium: t('common.orta'),
  large: t('desktop.buyuk'),
  xlarge: t('desktop.ekstra_buyuk'),
};

const SCALE_VALUE = {
  small: 0.82,
  medium: 1.0,
  large: 1.2,
  xlarge: 1.45,
};

/** Simge kutusu (48 px) `transform: scale` ile büyür ama yerleşimde yer tutmaz: büyütülen yarım fark kadar dikey boşluk ayrılır, yoksa
 *  ikon altındaki etiketin üstüne biner. Küçültmede ek boşluk gerekmez. */
const ICON_BOX_PX = 48;
export const scaleMargin = (factor) => Math.max(0, ((factor || 1) - 1) * (ICON_BOX_PX / 2));

const CURATED_ESSENTIAL_CATEGORIES = [
  // OpenDeX's own icons are placed first by buildDefaultSlots; these are the Android daily drivers.
  { key: 'browser', test: (pkg, name) => /chrome|browser|sbrowser|firefox|opera|edge|internet|tarayıcı/i.test(`${pkg} ${name}`) },
  { key: 'files', test: (pkg, name) => /files|filemanager|documentsui|myfiles|dosyalar|dosya/i.test(`${pkg} ${name}`) },
  { key: 'gallery', test: (pkg, name) => /gallery|photos|fotoğraf|galeri/i.test(`${pkg} ${name}`) },
  { key: 'camera', test: (pkg, name) => /camera|kamera/i.test(`${pkg} ${name}`) },
  { key: 'settings', test: (pkg, name) => (pkg === 'com.android.settings' || /settings|ayarlar/i.test(name)) && !pkg.includes('opendex') },
  { key: 'youtube', test: (pkg, name) => /youtube/i.test(`${pkg} ${name}`) },
  { key: 'messages', test: (pkg, name) => /whatsapp|messaging|mms|telegram|signal|mesaj/i.test(`${pkg} ${name}`) },
  { key: 'phone', test: (pkg, name) => /dialer|contacts|telefon|rehber/i.test(`${pkg} ${name}`) },
  { key: 'store', test: (pkg, name) => /vending|playstore|play store|store|mağaza/i.test(`${pkg} ${name}`) },
  { key: 'music', test: (pkg, name) => /spotify|music|müzik|ytmusic/i.test(`${pkg} ${name}`) },
  { key: 'calendar', test: (pkg, name) => /calendar|takvim/i.test(`${pkg} ${name}`) },
  { key: 'calculator', test: (pkg, name) => /calculator|hesap/i.test(`${pkg} ${name}`) },
  { key: 'notes', test: (pkg, name) => /notes|keep|notlar/i.test(`${pkg} ${name}`) },
];

// The cell the n-th default item takes: columns fill top to bottom (see buildDefaultSlots).
const defaultCellOf = (index) => (index % ROWS) * COLUMNS + Math.floor(index / ROWS);

/** Puts OpenDeX's built-in icons that the saved layout does not mention at all back on the desktop. Returns the SAME object when
 *  nothing is missing. An icon the user hid is in the saved layout (hidden) and is left alone. */
export function restoreMissingBuiltins(layoutObj, savedLayout) {
  const known = new Set((savedLayout || []).map((entry) => entry.package));
  const next = { ...layoutObj };
  let changed = false;
  BUILTIN_SYSTEM_APPS.forEach((app, index) => {
    if (known.has(app.package)) return;
    let cell = defaultCellOf(index);
    if (next[cell]) cell = Array.from({ length: CELLS }, (_, i) => i).find((i) => !next[i]) ?? -1;
    if (cell < 0) return;
    next[cell] = app.package;
    changed = true;
  });
  return changed ? next : layoutObj;
}

function buildDefaultSlots(apps) {
  const effectiveApps = apps && apps.length > 2 ? apps : DEFAULT_FALLBACK_APPS;
  const chosenPkgs = new Set();
  const sorted = [];

  // Built-in system apps first
  for (const app of effectiveApps) {
    if (app.isBuiltin && !chosenPkgs.has(app.package)) {
      sorted.push(app);
      chosenPkgs.add(app.package);
    }
  }

  // Curated essentials (at most 1 app per essential category)
  for (const cat of CURATED_ESSENTIAL_CATEGORIES) {
    const match = effectiveApps.find(
      (a) => !chosenPkgs.has(a.package) && cat.test(a.package, a.display_name)
    );
    if (match) {
      sorted.push(match);
      chosenPkgs.add(match.package);
    }
  }

  // NOTE: Windows / DeX design pattern:
  // We do NOT append all remaining installed apps!
  // The desktop holds only curated essential favorites (~10-14 apps).
  // All other apps live in the App Drawer / Start Menu and can be pinned to desktop on demand.

  // Assign column-by-column (filling down each column first: 7 items per column)
  const layout = {};
  sorted.forEach((app, index) => {
    if (index < CELLS) {
      const column = Math.floor(index / ROWS);
      const row = index % ROWS;
      const cell = row * COLUMNS + column;
      layout[cell] = app.package;
    }
  });

  return layout;
}

/**
 * Masaüstü ızgarası. AnimatePresence'in DOĞRUDAN çocuğu olan bir <div ref> React 18.3'te "`ref` is not a prop" uyarısı verir
 * (AnimatePresence çocuğun props'unu okur): ref bu yüzden `boxRef` adıyla geçirilip kutuya burada bağlanır.
 */
function GridBox({ boxRef, ...props }) {
  return <div ref={boxRef} {...props} />;
}

export default function Desktop() {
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

  // Rename & Folder Modal state
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [activeFolder, setActiveFolder] = useState(null);
  const [showAddAppPicker, setShowAddAppPicker] = useState(false);
  const [folderAppSearch, setFolderAppSearch] = useState('');

  // Display modes & settings
  const [scale, setScale] = useState(() => {
    try {
      const stored = window.localStorage.getItem('opendex_desktop_scale');
      return Object.prototype.hasOwnProperty.call(SCALE_VALUE, stored) ? stored : 'medium';   // bilinmeyen/eski değer güvenli ölçeğe döner
    } catch {
      return 'medium';
    }
  });

  const wallpaper = useWallpaper();
  const randomizeWallpaper = useWallpaperStore((s) => s.randomize);
  const showGrid = useWallpaperStore((s) => s.prefs.mode === 'builtin' && s.prefs.id === 'plain'); // ızgara yalnız "Düz" kapakta

  // Interaction states
  const gridRef = useRef(null);
  // Simge taşıma işaretçi olaylarıyla (useIconDrag.js): HTML5 sürükle-bırak Tauri'de (Windows) çalışmaz.
  const iconDrag = useIconDrag({
    gridRef,
    columns: COLUMNS,
    rows: ROWS,
    onDrop: (from, to) => move(from, to),
    onStart: () => setMenu(null),
  });
  const dragging = iconDrag.draggingCell;
  const target = iconDrag.overCell;
  const [selected, setSelected] = useState(null);
  const [menu, setMenu] = useState(null); // { x, y, cell, itemId }
  const [submenu, setSubmenu] = useState(null); // { type, top, left }
  const [spin, setSpin] = useState(0);
  const [showHiddenModal, setShowHiddenModal] = useState(false);
  const [showWallpaper, setShowWallpaper] = useState(false);
  const [iconVersions, setIconVersions] = useState({});

  const { theme, toggleTheme } = useTheme();

  // Stores & APIs
  const openWindow = useWindowStore((s) => s.openWindow);
  const pushToast = useSystemStore((s) => s.pushToast);
  // The menu offers only what can be done now: what needs the phone (its icons, its screen) waits until it is connected.
  const phoneConnected = useSystemStore((s) => s.connectionState === 'connected');
  const [iconSweep, setIconSweep] = useState(null);   // { done, total } while every icon is re-fetched
  const deviceLabel = useSystemStore((s) => s.deviceLabel);
  const setLaunchpadOpen = useSystemStore((s) => s.setLaunchpadOpen);
  const openSettings = useSystemStore((s) => s.openSettings);

  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const submenuRef = useRef(null);

  // Persist scale
  useEffect(() => {
    try {
      window.localStorage.setItem('opendex_desktop_scale', scale);
    } catch {}
  }, [scale]);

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
      } catch {
        // Fallback local storage
        try {
          window.localStorage.setItem('opendex_desktop_slots_v4', JSON.stringify(backendArray));
        } catch {}
      }
    },
    []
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

  // Drag & drop movement between slots
  const move = (from, to) => {
    if (from === to) return;
    const current = { ...layout };
    const movingId = current[from];
    if (!movingId) return;

    // Check collision: if destination is occupied, snap back
    if (current[to]) {
      const occupant = resolve(current[to]);
      pushToast(t('desktop.value_konumu_dolu_simge_eski_yerine', { value: occupant?.name || 'Hedef' }));
      return;
    }

    delete current[from];
    current[to] = movingId;
    persistLayout(current);
  };

  // Close context menu & submenus
  const closeMenu = useCallback(() => {
    setSubmenu(null);
    setMenu(null);
  }, []);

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

  // Keyboard navigation: Escape closes menu/selection, F2 renames, Enter launches or confirms rename
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'r') {
        // The browser's own reload would restart the app. With a phone window in focus Ctrl+R belongs to that app (Chrome reloads).
        event.preventDefault();
        const phoneWindowFocused = useWindowStore.getState().windows.some((w) => w.focused && !w.minimized);
        if (!phoneWindowFocused && !event.target?.closest?.('input, textarea, select, [contenteditable]')) refresh();
      } else if (event.key === 'Escape') {
        closeMenu();
        setSelected(null);
        setEditingId(null);
        setActiveFolder(null);
      } else if (event.key === 'F2' && selected) {
        const entry = resolve(selected);
        if (entry && entry.kind === 'custom') {
          setEditingId(selected);
          setEditingName(entry.name);
        }
      } else if (event.key === 'Enter' && selected) {
        if (editingId) {
          handleSaveRename(editingId);
        } else {
          const entry = resolve(selected);
          if (entry) {
            handleLaunchItem(entry);
          }
        }
      }
    };

    const onDown = (event) => {
      const target = event.target;
      const insideMenu = menuRef.current?.contains(target);
      const insideSubmenu = submenuRef.current?.contains(target);
      if (!insideMenu && !insideSubmenu) closeMenu();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [closeMenu, selected, resolve, editingId, editingName, refresh]);

  // Open context menu with bounds safety
  const openMenu = (event, cell, itemId) => {
    event.preventDefault();
    event.stopPropagation();
    setSubmenu(null);

    const rect = rootRef.current?.getBoundingClientRect();
    const width = 226;
    const height = itemId && itemId.startsWith('custom-') ? 140 : itemId ? 220 : 340;
    const rawX = event.clientX - (rect?.left ?? 0);
    const rawY = event.clientY - (rect?.top ?? 0);
    const maxX = Math.max(8, (rect?.width ?? 0) - width - 8);
    const maxY = Math.max(8, (rect?.height ?? 0) - height - 8);

    setMenu({
      x: Math.min(rawX, maxX),
      y: Math.min(rawY, maxY),
      cell,
      itemId,
    });
  };

  // Submenu positioning with automatic edge flip
  const toggleSubmenu = (type) => (event) => {
    const row = event.currentTarget;
    const rowRect = row.getBoundingClientRect();
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (!rootRect) return;

    const menuWidth = 226;
    const submenuWidth = 184;
    const gap = 6;
    const top = rowRect.top - rootRect.top;
    let left = (menu?.x ?? 0) + menuWidth + gap;

    if (left + submenuWidth > rootRect.width - 8) {
      left = (menu?.x ?? 0) - submenuWidth - gap;
    }

    setSubmenu((current) => (current?.type === type ? null : { type, top, left }));
  };

  // Find first unoccupied slot
  const firstFreeCell = (preferred) => {
    if (preferred !== null && preferred !== undefined && !layout[preferred]) return preferred;
    for (let cell = 0; cell < CELLS; cell += 1) {
      if (!layout[cell]) return cell;
    }
    return null;
  };

  // Add custom desktop item (e.g. folder or custom launcher)
  const addIcon = (cell) => {
    const free = firstFreeCell(cell);
    if (free === null) {
      pushToast(t('desktop.masaustu_dolu_maksimum_119_simge'));
      return;
    }
    const id = `custom-${Date.now()}`;
    const newName = t('desktop.yeni_klasor_value', { value: custom.length + 1 });
    const newFolder = { id, name: newName, type: 'folder', appIds: [] };
    const nextCustom = [...custom, newFolder];
    setCustom(nextCustom);
    const nextLayout = { ...layout, [free]: id };
    persistLayout(nextLayout, nextCustom);
    setSelected(id);
    setEditingId(id);
    setEditingName(newName);
    pushToast(t('desktop.newname_olusturuldu_yeniden', { newName }));
  };

  const startRename = (id) => {
    const entry = resolve(id);
    if (!entry) return;
    setEditingId(id);
    setEditingName(entry.name);
  };

  const handleSaveRename = (id) => {
    if (!editingId || editingId !== id) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      setCustom((current) =>
        current.map((item) => (item.id === id ? { ...item, name: trimmed } : item))
      );
      pushToast(t('desktop.klasor_adi_guncellendi_trimmed', { trimmed }));
    }
    setEditingId(null);
  };

  const renameFolder = (id, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCustom((current) =>
      current.map((item) => (item.id === id ? { ...item, name: trimmed } : item))
    );
  };

  const addAppToFolder = (folderId, pkg) => {
    setCustom((current) =>
      current.map((item) => {
        if (item.id !== folderId) return item;
        const appIds = item.appIds || [];
        if (appIds.includes(pkg)) return item;
        return { ...item, appIds: [...appIds, pkg] };
      })
    );
    setActiveFolder((current) =>
      current && current.id === folderId
        ? { ...current, appIds: [...(current.appIds || []), pkg] }
        : current
    );
    pushToast(t('desktop.uygulama_klasore_eklendi'));
  };

  const removeAppFromFolder = (folderId, pkg) => {
    setCustom((current) =>
      current.map((item) => {
        if (item.id !== folderId) return item;
        const appIds = (item.appIds || []).filter((p) => p !== pkg);
        return { ...item, appIds };
      })
    );
    setActiveFolder((current) =>
      current && current.id === folderId
        ? { ...current, appIds: (current.appIds || []).filter((p) => p !== pkg) }
        : current
    );
    pushToast(t('desktop.uygulama_klasorden_cikarildi'));
  };

  const resetToCuratedDefaults = () => {
    const defaults = buildDefaultSlots(apps);
    persistLayout(defaults);
    setSelected(null);
    setSpin((v) => v + 1);
    pushToast(t('desktop.masaustu_windows_dex_tarzi_varsayilan'));
  };

  // Remove custom item
  const removeIcon = (id) => {
    const nextCustom = custom.filter((item) => item.id !== id);
    setCustom(nextCustom);
    const next = { ...layout };
    for (const key of Object.keys(next)) {
      if (next[Number(key)] === id) delete next[Number(key)];
    }
    persistLayout(next, nextCustom);
    setSelected(null);
    pushToast(t('desktop.simge_masaustunden_silindi'));
  };

  // Remove app from desktop (hide)
  const removeAppFromDesktop = (app) => {
    const next = { ...layout };
    for (const key of Object.keys(next)) {
      if (next[Number(key)] === app.package) delete next[Number(key)];
    }
    persistLayout(next);
    setSelected(null);
    pushToast(t('desktop.display_name_masaustunden_kaldirildi', { display_name: app.display_name }));
  };

  // "Simgeleri yönet" penceresinin tek yazma yolu: düzeni kaydeder; artık masaüstünde olmayan seçili simge seçimden düşer.
  const applyManagedLayout = (next) => {
    persistLayout(next);
    setSelected((current) => (current && Object.values(next).includes(current) ? current : null));
  };

  // Force re-extract app icon from device
  const handleForceReExtractIcon = async (app) => {
    pushToast(t('desktop.display_name_ikonu_cihazdan_yeniden', { display_name: app.display_name }));
    try {
      const res = await api.post(`/api/apps/icon-v2/${encodeURIComponent(app.package)}/refresh`);
      if (res?.ok) {
        setIconVersions((prev) => ({ ...prev, [app.package]: Date.now() }));
        const kb = Math.round(((res.bytes || 0) / 1024) * 10) / 10;
        pushToast(t('desktop.ikon_basarili_display_name_kb_kb', { display_name: app.display_name, kb, value: res.duration_ms || 0 }));
      } else {
        pushToast(t('desktop.ikon_hatasi_display_name_value', { display_name: app.display_name, value: res?.error || t('desktop.cekilemedi') }));
      }
    } catch (err) {
      pushToast(t('desktop.ikon_istek_hatasi_display_name_value', { display_name: app.display_name, value: err.message || err }));
    }
  };

  // Every phone app's icon fetched again from the phone (an app that changed its icon, a cache that kept a wrong one). Three at a
  // time: the phone is not asked a hundred things at once, and each icon is swapped in as soon as it arrives.
  const ICON_SWEEP_PARALLEL = 3;
  const handleRefreshAllIcons = async () => {
    if (iconSweep) return;
    const list = appsRef.current.filter((app) => app?.package && !app.isBuiltin && !app.package.startsWith('com.opendex.'));
    if (!list.length) return;
    let done = 0;
    let failed = 0;
    setIconSweep({ done, total: list.length });
    pushToast(t('desktop.ikonlar_yenileniyor', { total: list.length }));
    const queue = [...list];
    const worker = async () => {
      while (queue.length) {
        const app = queue.shift();
        try {
          const res = await api.post(`/api/apps/icon-v2/${encodeURIComponent(app.package)}/refresh`);
          if (res?.ok) setIconVersions((prev) => ({ ...prev, [app.package]: Date.now() }));
          else failed += 1;
        } catch {
          failed += 1;
        }
        done += 1;
        setIconSweep({ done, total: list.length });
      }
    };
    await Promise.all(Array.from({ length: ICON_SWEEP_PARALLEL }, worker));
    setIconSweep(null);
    pushToast(failed
      ? t('desktop.ikonlar_yenilendi_hatali', { ok: list.length - failed, failed })
      : t('desktop.ikonlar_yenilendi', { ok: list.length }));
  };

  // Launch app or action
  const handleLaunchItem = (entry) => {
    if (!entry) return;
    if (entry.kind === 'custom') {
      setActiveFolder(entry);
      setShowAddAppPicker(false);
      setFolderAppSearch('');
      return;
    }
    if (entry.app.package === 'com.opendex.settings') {
      openSettings();
      openOpenDexSettings();
      return;
    }
    openWindow(entry.app).catch((exc) => {
      pushToast(exc.message || t('desktop.pencere_acilamadi'));
    });
  };

  const handleLaunchMirror = () => {
    handleLaunchItem({
      kind: 'app',
      app: { package: 'com.opendex.screen_mirror', display_name: t('common.telefon_ekranini_yansit') },
    });
  };

  // Windows / DeX click behavior:
  // 1st click = select, 2nd click on selected = launch
  const handleItemClick = (e, id, entry) => {
    e.stopPropagation();
    closeMenu();
    if (selected === id) {
      handleLaunchItem(entry);
    } else {
      setSelected(id);
    }
  };

  // Double click = instant launch
  const handleItemDoubleClick = (e, id, entry) => {
    e.stopPropagation();
    closeMenu();
    handleLaunchItem(entry);
  };

  const menuItem = resolve(menu?.itemId);
  const hiddenCount = desktopStats(apps, layout, CELLS).off;

  return (
    <main
      ref={rootRef}
      role="main"
      aria-label={t('desktop.dex_masaustu')}
      className="relative flex h-full w-full flex-col p-2.5 sm:p-4 overflow-hidden select-none"
      onClick={() => {
        setSelected(null);
        closeMenu();
      }}
      onContextMenu={(event) => openMenu(event, null, null)}
    >
      {/* İnce çalışma ızgarası: yalnız düz kapakta; resimli/renkli kapakta kapağı bozmasın */}
      {showGrid && <div className="workspace-grid pointer-events-none absolute inset-0" aria-hidden="true" />}

      <AnimatePresence mode="wait">
        {loading ? (
          <DesktopLoadingSkeleton key="loading-skeleton" deviceLabel={deviceLabel || t('common.android_cihazi')} />
        ) : (
          <GridBox
            key={spin}
            boxRef={gridRef}
            className="relative grid h-full w-full min-h-0 flex-1 gap-1"
            style={{
              gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${ROWS}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: CELLS }, (_, cell) => {
              const id = layout[cell];
              const entry = resolve(id);
              const occupied = Boolean(entry);
              const isDropTarget = target === cell && !occupied && dragging !== null;

              return (
                <div
                  key={cell}
                  data-desktop-cell={cell}
                  onContextMenu={(event) => openMenu(event, cell, id ?? null)}
                  className={cn(
                    'relative grid min-h-0 min-w-0 place-items-center rounded-[8px] transition-colors',
                    isDropTarget && 'bg-accent/45 ring-1 ring-primary/50'
                  )}
                >
                  {entry && id && (
                    <button
                      type="button"
                      {...iconDrag.bind(cell)}
                      style={iconDrag.styleFor(cell)}
                      onClick={(event) => handleItemClick(event, id, entry)}
                      onDoubleClick={(event) => handleItemDoubleClick(event, id, entry)}
                      aria-label={entry.name}
                      title={entry.name}
                      className={cn(
                        'relative flex size-full min-w-0 touch-none cursor-default flex-col items-center justify-center gap-1 rounded-[8px] px-0.5 py-1 text-center transition-all duration-150 hover:bg-accent/35',
                        selected === id && 'bg-accent/60 ring-1 ring-primary/45 shadow-sm',
                        dragging === cell && 'opacity-90 shadow-lg'
                      )}
                    >
                      <span
                        className="origin-center transition-transform duration-150"
                        style={{ transform: `scale(${SCALE_VALUE[scale] || 1})`, marginBlock: scaleMargin(SCALE_VALUE[scale]) }}
                      >
                        {entry.kind === 'app' ? (
                          <div className="relative flex size-12 items-center justify-center shrink-0 pointer-events-none">
                            <AppIcon
                              pkg={entry.app.package}
                              displayName={entry.app.display_name}
                              size={44}
                              version={iconVersions[entry.app.package] || iconEpoch}
                            />
                          </div>
                        ) : (
                          <span className="relative grid size-11 place-items-center rounded-[12px] border border-border/80 bg-muted/80 text-foreground/85 shadow-sm backdrop-blur-sm overflow-hidden">
                            {entry.appIds && entry.appIds.length > 0 ? (
                              <div className="grid grid-cols-2 gap-0.5 p-1 size-full place-items-center">
                                {entry.appIds.slice(0, 4).map((pkg) => (
                                  <div key={pkg} className="size-4 flex items-center justify-center overflow-hidden">
                                    <AppIcon pkg={pkg} size={15} />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <Folder className="size-6 text-app-files" strokeWidth={1.9} />
                            )}
                            {entry.appIds && entry.appIds.length > 0 && (
                              <span className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-[8px] font-bold text-primary-foreground shadow-sm">
                                {entry.appIds.length}
                              </span>
                            )}
                          </span>
                        )}
                      </span>

                      {editingId === id ? (
                        <input
                          type="text"
                          autoFocus
                          aria-label={t('files.yeni_ad')}
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (isImeKey(e)) return;
                            if (e.key === 'Enter') handleSaveRename(id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          onBlur={() => handleSaveRename(id)}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="w-full text-center text-[10.5px] font-medium leading-[13px] bg-popover text-foreground rounded border border-primary px-1 py-0.5 outline-none shadow-sm z-20"
                        />
                      ) : (
                        <span className="desktop-ink w-full truncate px-1 text-[10.5px] font-medium leading-[13px] select-none">
                          {entry.name}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </GridBox>
        )}
      </AnimatePresence>

      {/* Main Desktop Context Menu */}
      {menu && (
        <MenuSurface
          ref={menuRef}
          aria-label={t('desktop.masaustu_menusu')}
          className="absolute z-40 w-[226px]"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {menuItem ? (
            <>
              <MenuLabel>{menuItem.name}</MenuLabel>
              <MenuItem
                icon={<Play className="size-3.5 text-primary" />}
                label={t('desktop.uygulamayi_ac')}
                onClick={() => {
                  handleLaunchItem(menuItem);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<LayoutGrid className="size-3.5" />}
                label={t('common.sec')}
                onClick={() => {
                  setSelected(menu.itemId);
                  closeMenu();
                }}
              />

              {menuItem.kind === 'app' && (
                <>
                  {/* A phone app's icon comes from the phone (only while it is connected); OpenDeX's own tools have no package to show. */}
                  {phoneConnected && !menuItem.app.isBuiltin && !menuItem.app.package?.startsWith('com.opendex.') && (
                    <MenuItem
                      icon={<RefreshCw className="size-3.5 text-muted-foreground" />}
                      label={t('desktop.ikonu_yeniden_cek_debug')}
                      onClick={() => {
                        handleForceReExtractIcon(menuItem.app);
                        closeMenu();
                      }}
                    />
                  )}
                  {!menuItem.app.isBuiltin && !menuItem.app.package?.startsWith('com.opendex.') && (
                    <MenuItem
                      icon={<AppWindow className="size-3.5 text-muted-foreground" />}
                      label={t('desktop.paket_bilgisi')}
                      onClick={() => {
                        pushToast(`Paket: ${menuItem.app.package}`);
                        closeMenu();
                      }}
                    />
                  )}
                  <MenuSeparator />
                  <MenuItem
                    icon={<EyeOff className="size-3.5" />}
                    label={t('desktop.masaustunden_kaldir')}
                    destructive
                    onClick={() => {
                      removeAppFromDesktop(menuItem.app);
                      closeMenu();
                    }}
                  />
                </>
              )}

              {menuItem.kind === 'custom' && (
                <>
                  <MenuItem
                    icon={<FolderOpen className="size-3.5 text-primary" />}
                    label={t('desktop.klasoru_ac')}
                    onClick={() => {
                      handleLaunchItem(menuItem);
                      closeMenu();
                    }}
                  />
                  <MenuItem
                    icon={<Edit2 className="size-3.5 text-muted-foreground" />}
                    label={t('desktop.yeniden_adlandir')}
                    hint="F2"
                    onClick={() => {
                      startRename(menu.itemId);
                      closeMenu();
                    }}
                  />
                  <MenuItem
                    icon={<FolderPlus className="size-3.5 text-muted-foreground" />}
                    label={t('desktop.uygulama_ekle_yonet')}
                    onClick={() => {
                      setActiveFolder(menuItem);
                      setShowAddAppPicker(true);
                      closeMenu();
                    }}
                  />
                  <MenuSeparator />
                  <MenuItem
                    icon={<Trash2 className="size-3.5" />}
                    label={t('common.sil')}
                    destructive
                    onClick={() => {
                      removeIcon(menu.itemId);
                      closeMenu();
                    }}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <MenuItem
                icon={<Plus className="size-3.5 text-primary" />}
                label={t('desktop.yeni_klasor')}
                hint={t('desktop.uygulama_grubu')}
                onClick={() => {
                  addIcon(menu.cell);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<RotateCcw className="size-3.5" />}
                label={t('desktop.varsayilan_duzen_windows_dex')}
                hint={t('desktop.onemli_uygulamalar')}
                onClick={() => {
                  resetToCuratedDefaults();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Grid2x2 className="size-3.5" />}
                label={t('desktop.gorunum_modu')}
                hint={SCALE_LABEL[scale]}
                right={<ChevronRight className="size-3.5 text-muted-foreground" />}
                aria-haspopup="menu"
                aria-expanded={submenu?.type === 'scale'}
                onClick={toggleSubmenu('scale')}
              />
              <MenuItem
                icon={<RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />}
                label={t('files.yenile')}
                hint="Ctrl+R"
                disabled={refreshing}
                onClick={() => {
                  refresh();
                  closeMenu();
                }}
              />
              {phoneConnected && (
                <MenuItem
                  icon={<RefreshCw className={cn('size-3.5 text-muted-foreground', iconSweep && 'animate-spin')} />}
                  label={t('desktop.tum_ikonlari_yeniden_cek')}
                  hint={iconSweep ? `${iconSweep.done}/${iconSweep.total}` : undefined}
                  disabled={Boolean(iconSweep)}
                  onClick={() => {
                    handleRefreshAllIcons();
                    closeMenu();
                  }}
                />
              )}
              <MenuSeparator />
              <MenuItem
                icon={<ImageIcon className="size-3.5" />}
                label={t('desktop.arka_plani_degistir')}
                hint={wallpaper.name}
                onClick={() => {
                  setShowWallpaper(true);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<Shuffle className="size-3.5" />}
                label={t('desktop.rastgele_arka_plan')}
                onClick={() => {
                  randomizeWallpaper();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={theme === 'dark' ? <Sun className="size-3.5 text-window-minimize" /> : <Moon className="size-3.5 text-app-mail" />}
                label={theme === 'dark' ? t('desktop.acik_tema') : t('desktop.koyu_tema')}
                onClick={() => {
                  toggleTheme();
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<MonitorCog className="size-3.5" />}
                label={t('desktop.ekran_ayarlari')}
                onClick={() => {
                  openSettings();
                  openOpenDexSettings();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              {phoneConnected && (
                <MenuItem
                  icon={<Smartphone className="size-3.5 text-primary" />}
                  label={t('common.telefon_ekranini_yansit')}
                  onClick={() => {
                    handleLaunchMirror();
                    closeMenu();
                  }}
                />
              )}
              <MenuItem
                icon={<LayoutGrid className="size-3.5" />}
                label={t('desktop.uygulama_cekmecesi')}
                onClick={() => {
                  setLaunchpadOpen(true);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<SlidersHorizontal className="size-3.5 text-muted-foreground" />}
                label={hiddenCount > 0 ? t('desktop.simgeleri_yonet_hiddencount', { hiddenCount }) : t('desktop.simgeleri_yonet_2')}
                onClick={() => {
                  setShowHiddenModal(true);
                  closeMenu();
                }}
              />
            </>
          )}
        </MenuSurface>
      )}

      {/* Flyout Submenu (Görünüm modu) */}
      {submenu && (
        <MenuSurface
          ref={submenuRef}
          aria-label={t('desktop.gorunum_modu')}
          className="absolute z-50 w-[184px]"
          style={{ left: submenu.left, top: submenu.top }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {Object.keys(SCALE_LABEL).map((mode) => (
            <MenuItem
              key={mode}
              icon={<Grid2x2 className="size-3.5" />}
              label={SCALE_LABEL[mode]}
              active={scale === mode}
              onClick={() => {
                setScale(mode);
                closeMenu();
              }}
            />
          ))}
        </MenuSurface>
      )}

      {/* Arka plan: kapak resmi galerisi, resimlerim, renkler, ayarlar (WallpaperDialog) */}
      <WallpaperDialog open={showWallpaper} onClose={() => setShowWallpaper(false)} />

      {/* Simgeleri yönet: hangi uygulamalar masaüstünde görünsün (ManageIconsDialog) */}
      <ManageIconsDialog
        open={showHiddenModal}
        onClose={() => setShowHiddenModal(false)}
        apps={apps}
        layout={layout}
        custom={custom}
        cells={CELLS}
        getDefaultLayout={() => buildDefaultSlots(apps)}
        onLayoutChange={applyManagedLayout}
      />

      {/* Active Folder Window Modal */}
      <Dialog open={Boolean(activeFolder)} onClose={() => setActiveFolder(null)} label={t('common.klasor')} className="max-w-lg overflow-hidden">
        {/* JSX çocukları Dialog kapalıyken de hesaplanır: activeFolder null iken .name okumasın */}
        {activeFolder && (
          <>
              {/* Folder Header */}
              <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-app-files/15 text-app-files ring-1 ring-app-files/30">
                    <Folder className="size-5" />
                  </span>
                  <div>
                    <input
                      type="text"
                      aria-label={t('desktop.klasor_adi')}
                      value={activeFolder.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setActiveFolder((prev) => ({ ...prev, name: val }));
                        renameFolder(activeFolder.id, val);
                      }}
                      className="text-base font-bold bg-transparent border-b border-transparent hover:border-border focus:border-primary outline-none px-0.5 max-w-[220px]"
                      placeholder={t('desktop.klasor_adi')}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {t('desktop.value_uygulama_iceriyor_basliga', { value: activeFolder.appIds?.length || 0 })}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant={showAddAppPicker ? 'secondary' : 'default'}
                    onClick={() => setShowAddAppPicker((v) => !v)}
                    startIcon={<Plus className="size-3.5" />}
                  >
                    {showAddAppPicker ? t('desktop.listeyi_gizle') : t('desktop.uygulama_ekle_2')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setActiveFolder(null)}
                    className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              {/* Content */}
              <div className="p-5">
                {showAddAppPicker ? (
                  <div className="space-y-3">
                    <div className="relative">
                      <Search className="absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
                      <input
                        type="text"
                        aria-label={t('desktop.klasore_eklenecek_uygulama_ara')}
                        placeholder={t('desktop.klasore_eklenecek_uygulama_ara')}
                        value={folderAppSearch}
                        onChange={(e) => setFolderAppSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1 dex-scroll">
                      {apps
                        .filter(
                          (a) =>
                            !activeFolder.appIds?.includes(a.package) &&
                            (a.display_name?.toLowerCase().includes(folderAppSearch.toLowerCase()) ||
                              a.package?.toLowerCase().includes(folderAppSearch.toLowerCase()))
                        )
                        .map((app) => (
                          <div
                            key={app.package}
                            className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 p-2 hover:bg-accent/40"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <AppIcon pkg={app.package} displayName={app.display_name} size={30} />
                              <span className="truncate text-xs font-medium">{app.display_name}</span>
                            </div>
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => addAppToFolder(activeFolder.id, app.package)}
                              startIcon={<Plus className="size-3" />}
                            >
                              {t('desktop.ekle')}
                            </Button>
                          </div>
                        ))}
                    </div>
                  </div>
                ) : (
                  <>
                    {activeFolder.appIds && activeFolder.appIds.length > 0 ? (
                      <div className="grid grid-cols-4 sm:grid-cols-5 gap-3 max-h-72 overflow-y-auto dex-scroll p-1">
                        {activeFolder.appIds.map((pkg) => {
                          const app = apps.find((a) => a.package === pkg) || {
                            package: pkg,
                            display_name: pkg.split('.').pop(),
                          };
                          return (
                            <div
                              key={pkg}
                              className="group/folderapp relative flex flex-col items-center justify-center p-2 rounded-xl hover:bg-accent/50 transition-colors cursor-pointer"
                              onClick={() => {
                                openWindow(app);
                                setActiveFolder(null);
                              }}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeAppFromFolder(activeFolder.id, pkg);
                                }}
                                title={t('desktop.klasorden_cikar')}
                                className="absolute top-0.5 right-0.5 size-5 rounded-full bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground opacity-0 group-hover/folderapp:opacity-100 transition-opacity grid place-items-center cursor-pointer"
                              >
                                <X className="size-3" />
                              </button>
                              <div className="size-11 flex items-center justify-center">
                                <AppIcon pkg={app.package} displayName={app.display_name} size={40} />
                              </div>
                              <span className="mt-1 text-[11px] font-medium text-center truncate max-w-[72px]">
                                {app.display_name}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-8 text-center">
                        <Folder className="mx-auto size-12 text-muted-foreground/40 mb-2" strokeWidth={1.5} />
                        <p className="text-sm font-semibold text-foreground">{t('desktop.bu_klasor_henuz_bos')}</p>
                        <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                          {t('desktop.android_uygulamalarinizi_buraya')}
                        </p>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="mt-4"
                          onClick={() => setShowAddAppPicker(true)}
                          startIcon={<Plus className="size-3.5 text-primary" />}
                        >
                          {t('desktop.uygulama_ekle')}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
          </>
        )}
      </Dialog>
    </main>
  );
}
