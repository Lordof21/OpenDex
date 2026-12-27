// OpenDeX Desktop Home Screen — Ported from Smooth Resize Studio & Desktop Icon Grid
// Complete with 17x7 slot grid, multi-wallpaper engine, dynamic scaling, custom folder icons,
// drag-and-drop rearrangement, floating status badge, and desktop/icon context menus.

import React, { Suspense, lazy, useState, useEffect, useRef } from 'react';

import { useIconDrag } from '../useIconDrag.js';
const ManageIconsDialog = lazy(() => import('../ManageIconsDialog.jsx'));
const WallpaperDialog = lazy(() => import('../wallpaper/WallpaperDialog.jsx'));
import { useWallpaper } from '../wallpaper/useWallpaper.js';
import { useWallpaperStore } from '../wallpaper/wallpaperStore.js';
import { desktopStats } from '../manageIcons.js';
import { useWindowStore } from '../../window/windowStore.js';
import { openApp } from '../../window/openApp.js';
import { keepsItsKeys } from '../../window/phoneInput.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useTheme } from '../../state/ThemeContext.jsx';
import { openOpenDexSettings } from '../../settings/SettingsPanel.jsx';
import { t } from '../../i18n/index.js';
import {
  CELLS,
  COLUMNS,
  ROWS,
  SCALE_VALUE,
  buildDefaultSlots,
  foldersFromLayout,
  restoreMissingBuiltins,
  scaleMargin,
} from './layout.js';
import DesktopContextMenu from './DesktopContextMenu.jsx';
import DesktopFolderDialog from './DesktopFolderDialog.jsx';
import DesktopGrid from './DesktopGrid.jsx';
import { useDesktopFolders } from './useDesktopFolders.js';
import { useDesktopIconRefresh } from './useDesktopIconRefresh.js';
import { useDesktopLayout } from './useDesktopLayout.js';
import { useDesktopMenu } from './useDesktopMenu.js';

export { CELLS, COLUMNS, ROWS, foldersFromLayout, restoreMissingBuiltins, scaleMargin };

export default function Desktop() {
  const pushToast = useSystemStore((s) => s.pushToast);
  const {
    apps, appsRef, layout, custom, setCustom, loading, refreshing, iconEpoch, persistLayout, resolve, refresh,
  } = useDesktopLayout(pushToast);
  const {
    editingId, setEditingId, editingName, setEditingName, activeFolder, setActiveFolder, showAddAppPicker, setShowAddAppPicker,
    folderAppSearch, setFolderAppSearch, startRename, handleSaveRename, renameFolder, addAppToFolder, removeAppFromFolder,
  } = useDesktopFolders({ resolve, setCustom, pushToast });
  const { iconSweep, handleForceReExtractIcon, handleRefreshAllIcons } = useDesktopIconRefresh(appsRef, pushToast);
  const rootRef = useRef(null);
  const { menu, setMenu, submenu, menuRef, submenuRef, closeMenu, openMenu, toggleSubmenu } = useDesktopMenu(rootRef);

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
  const [selected, setSelected] = useState(null);
  const [spin, setSpin] = useState(0);
  const [showHiddenModal, setShowHiddenModal] = useState(false);
  const [showWallpaper, setShowWallpaper] = useState(false);

  const { theme, toggleTheme } = useTheme();

  // Stores & APIs
  // The menu offers only what can be done now: what needs the phone (its icons, its screen) waits until it is connected.
  const phoneConnected = useSystemStore((s) => s.connectionState === 'connected');
  const deviceLabel = useSystemStore((s) => s.deviceLabel);
  const setLaunchpadOpen = useSystemStore((s) => s.setLaunchpadOpen);
  const openSettings = useSystemStore((s) => s.openSettings);

  // Persist scale
  useEffect(() => {
    try {
      window.localStorage.setItem('opendex_desktop_scale', scale);
    } catch {}
  }, [scale]);

  // Drag & drop movement between slots
  const move = (from, to) => {
    if (from === to) return;
    const current = { ...layout };
    const movingId = current[from];
    if (!movingId) return;

    // Check collision: if destination is occupied, snap back
    if (current[to]) {
      const occupant = resolve(current[to]);
      pushToast(t('desktop.value_konumu_dolu_simge_eski_yerine', { value: occupant?.name || t('common.uygulama') }));
      return;
    }

    delete current[from];
    current[to] = movingId;
    persistLayout(current);
  };

  // A window in front has the keyboard: an icon chosen earlier must not answer its Enter. A click on the desktop takes it back
  // (leaveWindows), so there is never both a chosen icon and a window that types.
  const windowInFront = useWindowStore((s) => s.windows.some((w) => w.focused && !w.minimized));
  useEffect(() => {
    if (windowInFront) setSelected(null);
  }, [windowInFront]);

  // Keyboard navigation: Escape closes menu/selection, F2 renames, Enter launches or confirms rename
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'r') {
        // The browser's own reload would restart the app. With a phone window in focus Ctrl+R belongs to that app (Chrome reloads).
        event.preventDefault();
        const phoneWindowFocused = useWindowStore.getState().windows.some((w) => w.focused && !w.minimized);
        if (!phoneWindowFocused && !event.target?.closest?.('input, textarea, select, [contenteditable]')) refresh();
      } else if (useSystemStore.getState().launchpadOpen) {
        // The app drawer lies on top: its Enter would open the icon that is selected behind it as well.
      } else if (event.key === 'Escape') {
        closeMenu();
        setSelected(null);
        setEditingId(null);
        setActiveFolder(null);
      } else if (keepsItsKeys(event.target)) {
        // Enter in a dialog's button or a text field is that one's.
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
    openApp(entry.app);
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
    if (e.detail > 1) return;   // the second half of a double click: that one opens it, and counts once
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
      onPointerDownCapture={(event) => {
        if (event.button === 0) useWindowStore.getState().leaveWindows();
      }}
      onClick={() => {
        setSelected(null);
        closeMenu();
      }}
      onContextMenu={(event) => openMenu(event, null, null)}
    >
      {/* İnce çalışma ızgarası: yalnız düz kapakta; resimli/renkli kapakta kapağı bozmasın */}
      {showGrid && <div className="workspace-grid pointer-events-none absolute inset-0" aria-hidden="true" />}

      <DesktopGrid
        {...{ loading, deviceLabel, spin, gridRef, layout, resolve, iconDrag, openMenu, handleItemClick, handleItemDoubleClick, selected, scale,
          iconEpoch, editingId, setEditingId, editingName, setEditingName, handleSaveRename }}
      />

      <DesktopContextMenu
        {...{ menu, submenu, menuRef, submenuRef, menuItem, closeMenu, toggleSubmenu, scale, setScale, phoneConnected, refreshing, refresh,
          iconSweep, handleRefreshAllIcons, handleForceReExtractIcon, handleLaunchItem, handleLaunchMirror, setSelected, pushToast,
          removeAppFromDesktop, startRename, setActiveFolder, setShowAddAppPicker, removeIcon, addIcon, resetToCuratedDefaults,
          wallpaper, setShowWallpaper, randomizeWallpaper, theme, toggleTheme, openSettings, setLaunchpadOpen, hiddenCount, setShowHiddenModal }}
      />

      {/* Arka plan: kapak resmi galerisi, resimlerim, renkler, ayarlar (WallpaperDialog) */}
      {showWallpaper && (
        <Suspense fallback={null}>
          <WallpaperDialog open={showWallpaper} onClose={() => setShowWallpaper(false)} />
        </Suspense>
      )}

      {/* Simgeleri yönet: hangi uygulamalar masaüstünde görünsün (ManageIconsDialog) */}
      {showHiddenModal && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {/* Active Folder Window Modal */}
      <DesktopFolderDialog
        {...{ activeFolder, setActiveFolder, renameFolder, showAddAppPicker, setShowAddAppPicker, folderAppSearch, setFolderAppSearch,
          apps, addAppToFolder, removeAppFromFolder }}
      />
    </main>
  );
}
