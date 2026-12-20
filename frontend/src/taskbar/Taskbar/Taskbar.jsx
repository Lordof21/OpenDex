import { useShallow } from 'zustand/react/shallow';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';

import { useWindowStore } from '../../window/windowStore.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { fetchAppList } from '../../desktop/appRegistry.js';
import { useDeviceData } from '../../desktop/useDeviceData.js';
import { cn } from '../../lib/utils.js';

import { useDeviceHubStore } from '../../devices/deviceHubStore.js';
import { MediaWidget } from '../MediaWidget.jsx';
import MultiFocusNudge from '../../audioFocus/MultiFocusNudge.jsx';
import { usePanelMotion } from '../../ui/motion.js';
import { useTaskbarReorder } from '../useTaskbarReorder.js';
import { isBareTaskbarTarget, isWindowActive, notificationCounts, splitForOverflow } from '../taskbarModel.js';
import { restartDoneToast, restartFailedToast } from '../../window/appRestart.js';
import { useWebReloadAvailable } from '../../window/webReload.js';
import { usePageLink } from '../../links/pageLinks.js';
import { isFrontendOnlyWindow } from '../../window/frontendOnly.js';
import { isMirrorPackage } from '../../window/mirrorPackage.js';
import { Z_INDEX } from '../../ui/zIndex.js';
import { t as tt } from '../../i18n/index.js';
import { BUILTIN_TASKBAR_APPS, SETTINGS_TASK_ID } from './taskIds.js';
import TaskbarPopups from './TaskbarPopups.jsx';
import TaskbarStrip from './TaskbarStrip.jsx';
import TaskbarTray from './TaskbarTray.jsx';
import { buildTaskbarItems } from './taskbarItems.js';
import { useDesktopFullscreen } from './useDesktopFullscreen.js';
import { useFocusTimer } from './useFocusTimer.js';
import { useTaskbarActions } from './useTaskbarActions.js';
import { useTaskbarNotifications } from './useTaskbarNotifications.js';
import { useTaskbarSlots } from './useTaskbarSlots.js';
import { useWindowPreview } from './useWindowPreview.js';

export { BUILTIN_TASKBAR_APPS, SETTINGS_TASK_ID };

function useClock() {
  const [now, setNow] = useState(null);
  useEffect(() => {
    const update = () => setNow(new Date());
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export default function Taskbar({ windowSize = { width: 1920, height: 1080 } }) {
  const rootRef = useRef(null);
  const panelMotion = usePanelMotion();
  const [surface, setSurface] = useState(null);
  const [quickView, setQuickView] = useState('main');
  const [query, setQuery] = useState('');
  const [appsRegistry, setAppsRegistry] = useState([]);

  // Store bindings
  const windows = useWindowStore((s) => s.windows);
  // Only what the taskbar (and useTaskbarActions) reads: a whole-store subscription re-drew the taskbar on every store change.
  const system = useSystemStore(useShallow((s) => ({ settingsOpen: s.settingsOpen, settingsMinimized: s.settingsMinimized, settingsFocused: s.settingsFocused, batteryInfo: s.batteryInfo, hardwareStates: s.hardwareStates, toggleHardwareState: s.toggleHardwareState, dexQuickOpen: s.dexQuickOpen, openDexQuickPanel: s.openDexQuickPanel, closeDexQuickPanel: s.closeDexQuickPanel, toggleDexQuickPanel: s.toggleDexQuickPanel, launchpadOpen: s.launchpadOpen, setLaunchpadOpen: s.setLaunchpadOpen, openSettings: s.openSettings, restoreSettings: s.restoreSettings, minimizeSettings: s.minimizeSettings, focusSettings: s.focusSettings, closeSettings: s.closeSettings })));
  const {
    settingsOpen,
    settingsMinimized,
    settingsFocused,
    batteryInfo,
    hardwareStates,
    toggleHardwareState,
    dexQuickOpen,
    openDexQuickPanel,
    closeDexQuickPanel,
    toggleDexQuickPanel,
    launchpadOpen,
    setLaunchpadOpen,
  } = system;

  const {
    realNotifications, removeNotification, clearAll, fetchNotifications, notifications, setNotifications,
  } = useTaskbarNotifications();

  const media = useMediaDeck();
  const { sessions: allSessions, active: activeMedia, playing: isMediaPlaying } = media;

  // Load app list from backend
  const loadApps = useCallback(async ({ force = false } = {}) => {
    try {
      const remoteApps = await fetchAppList({ force });
      if (remoteApps?.length > 0) setAppsRegistry(remoteApps);
      return true;
    } catch {
      return false;
    }
  }, []);
  useDeviceData(loadApps);

  // Uygulama düğmesinin bağlam menüsü ({ id, anchorX }) ve "+N" taşma listesinin hizası; ikisi de `surface` yüzeyleridir.
  const [appMenu, setAppMenu] = useState(null);
  const [overflowAnchorX, setOverflowAnchorX] = useState(null);
  const menuOriginRef = useRef(null);

  // Hardware states and Volume integration
  const isWifiOn = hardwareStates?.wifi !== false;
  const isBtOn = hardwareStates?.bluetooth !== false;
  // Oturumun uygulamasına git: açıksa öne getir / küçültülmüşse geri yükle (zaten ön plandaysa dokunma — `launchApp`
  // etkin pencereyi küçültür, burada istenen bu değil); kapalıysa aç. Panel kapanır.
  const handleOpenMediaApp = (pkg) => {
    if (!pkg) return;
    const frontmost = windows.some((w) => (w.appId === pkg || w.package === pkg) && isWindowActive(w));
    if (frontmost) setSurface(null);
    else launchApp(pkg);
  };


  const { focusMinutes, setFocusMinutes, focusActive, focusClock, toggleFocus } = useFocusTimer(setNotifications);

  const surfaceRef = useRef(null);
  const now = useClock();
  const { navRef, leftRef, rightRef, launcherRef, measureRef, appSlots } = useTaskbarSlots();

  const isLauncherOpen = surface === 'launcher' || launchpadOpen;
  surfaceRef.current = surface;
  const {
    previewApp, previewAnchorX, previewTimerRef, closePreview, showPreview, schedulePreviewClose,
  } = useWindowPreview(surfaceRef);

  // Outside click & Escape to close popovers
  useEffect(() => {
    if (!surface && !launchpadOpen) return;
    // A panel closes on a press anywhere that is not the panel or its own button: the desktop, a WINDOW (its frame or its
    // stream — also when that stops the event, hence the capture phase) and the empty part of the taskbar. The one panel that
    // must survive a touch on a window — the DeX quick settings, to watch the effect of a setting — lives in
    // DexQuickPanelHost and keeps its own rule.
    const close = (event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      // `Element`, `HTMLElement` değil: panel içindeki bir SVG simgesine (çekmecenin ızgara/liste, yenile, kapat düğmelerinin ikonu) basış
      // da panele basıştır — SVG bir HTMLElement değildir, eskiden bu basışlar paneli kapatıyordu.
      if (target instanceof Element && target.closest('[data-taskbar-portal]')) return;
      if (rootRef.current?.contains(target) && !isBareTaskbarTarget(target, navRef.current)) return;
      setSurface(null);
      setLaunchpadOpen(false);
    };
    const escape = (event) => {
      if (event.key === 'Escape') {
        setSurface(null);
        setLaunchpadOpen(false);
      }
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', escape);
    };
  }, [surface, launchpadOpen, setLaunchpadOpen]);

  // Bağlam menüsü yalnız `appmenu` yüzeyiyle yaşar: yüzey değişince (dışarı tıklama, Esc, başka panel) menü verisi de gider.
  useEffect(() => {
    if (surface !== 'appmenu' && appMenu) setAppMenu(null);
  }, [surface, appMenu]);

  // "Cihaz bağla" penceresi açılınca (Cihaz Merkezi "+", bağlantı kesildi …) taskbar paneli arkasında bulanık kalmasın.
  const connectDialogOpen = useDeviceHubStore((s) => s.dialog.open);
  useEffect(() => {
    if (connectDialogOpen) {
      setSurface(null);
      setLaunchpadOpen(false);
    }
  }, [connectDialogOpen, setLaunchpadOpen]);

  // DeX hızlı ayar paneli DexQuickPanelHost'ta yaşar (tam ekranda da açılabilsin diye); yine de aynı anda tek yüzey açık.
  useEffect(() => {
    if (surface) closeDexQuickPanel();
  }, [surface, closeDexQuickPanel]);
  useEffect(() => {
    if (dexQuickOpen) {
      setSurface(null);
      setLaunchpadOpen(false);
    }
  }, [dexQuickOpen, setLaunchpadOpen]);

  const openDex = () => {
    setSurface(null);
    setLaunchpadOpen(false);
    openDexQuickPanel();
  };

  const toggleSurface = (next) => {
    closePreview();
    if (next === 'launcher') {
      if (isLauncherOpen) {
        setSurface(null);
        setLaunchpadOpen(false);
      } else {
        setSurface('launcher');
        setLaunchpadOpen(true);
      }
      return;
    }
    setLaunchpadOpen(false);
    setSurface((current) => (current === next ? null : next));
  };

  const openQuick = (view) => {
    closePreview();
    setLaunchpadOpen(false);
    setQuickView(view);
    setSurface((current) => (current === 'quick' && quickView === view ? null : 'quick'));
  };

  const { closeAppEverywhere, refreshApps, launchApp, closeTaskbarApp, closeWindow } = useTaskbarActions({
    windows, appsRegistry, setAppsRegistry, setSurface, setLaunchpadOpen, closePreview, system,
  });

  const { openAppIds, launcherOpenIds, launcherHandoffIds, allApps } = buildTaskbarItems({
    windows, settingsOpen, settingsFocused, settingsMinimized,
  });
  const { visible: visibleCount } = splitForOverflow(allApps.length, appSlots);
  const shownApps = allApps.slice(0, visibleCount);
  const hiddenApps = allApps.slice(visibleCount);
  const hiddenHasActive = hiddenApps.some((app) => app.isActive);
  // Sol (medya) ya da sağ küme genişleyince/daralınca kapasite yeniden ölçülür (ResizeObserver sonradan eklenen medya kartını göremez).
  const hasMediaCard = Boolean(activeMedia);
  useLayoutEffect(() => {
    measureRef.current?.();
  }, [allApps.length, hasMediaCard, focusActive]);
  const unreadByPackage = useMemo(() => notificationCounts(realNotifications), [realNotifications]);

  const previewAppData = previewApp
    ? allApps.find((app) => app.id === previewApp || app.package === previewApp) ||
      BUILTIN_TASKBAR_APPS.find((app) => app.id === previewApp || app.package === previewApp)
    : undefined;

  const reorder = useTaskbarReorder({
    ids: shownApps.filter((app) => app.id !== SETTINGS_TASK_ID).map((app) => app.id), // yalnız pencereler yer değiştirir (Ayarlar hep sonda)
    onCommit: (orderedIds) => useWindowStore.getState().reorderWindowsByIds(orderedIds),
    onDragStart: () => {
      closePreview();
      setSurface((current) => (current === 'appmenu' ? null : current));
    },
  });

  // ---- bağlam menüsü (basılı tut / sağ tık) ve "+N" listesi
  const menuWin = appMenu ? windows.find((w) => w.id === appMenu.id) || null : null;
  useEffect(() => {
    // Menünün penceresi menü açıkken kapandı (uygulama telefonda kapandı, başka yerden kapatıldı): menü de gider.
    if (appMenu && !menuWin) setSurface((current) => (current === 'appmenu' ? null : current));
  }, [appMenu, menuWin]);

  const openAppMenu = (id, el) => {
    closePreview();
    setLaunchpadOpen(false);
    menuOriginRef.current = el;
    const rect = el.getBoundingClientRect();
    setAppMenu({ id, anchorX: rect.left + rect.width / 2 });
    setSurface('appmenu');
  };

  const dismissAppMenu = () => {
    setSurface((current) => (current === 'appmenu' ? null : current));
    menuOriginRef.current?.focus?.({ preventScroll: true }); // klavyeyle kapatılınca odak düğmesine döner
  };

  const toggleOverflow = (el) => {
    closePreview();
    setLaunchpadOpen(false);
    if (el) {
      const rect = el.getBoundingClientRect();
      setOverflowAnchorX(rect.left + rect.width / 2);
    }
    setSurface((current) => (current === 'overflow' ? null : 'overflow'));
  };

  const hasAppSession = (w) => !w.isEcoWorkspace && !isFrontendOnlyWindow(w) && !isMirrorPackage(w.package);

  // "Sayfayı yenile": telefona yalnız menü açıkken ve yalnız gerçek uygulaması olan pencere için sorulur (webReload.js).
  const menuHasWebPage = useWebReloadAvailable(
    menuWin?.id,
    surface === 'appmenu' && Boolean(menuWin) && hasAppSession(menuWin),
  );

  // "PC'de aç": uygulama gösterdiği sayfanın adresini bildiriyorsa menüde görünür (telefona yalnız menü açıkken sorulur).
  const menuPageLink = usePageLink(
    menuWin?.id,
    surface === 'appmenu' && Boolean(menuWin) && hasAppSession(menuWin),
  );

  const restartMenuApp = async (id) => {
    try {
      const result = await useWindowStore.getState().restartWindowApp(id);
      useSystemStore.getState().pushToast?.(restartDoneToast(result));
    } catch (err) {
      useSystemStore.getState().pushToast?.(restartFailedToast(err));
    }
  };

  const closeAllOfApp = (w) => {
    closePreview();
    windows.filter((x) => x.package && x.package === w.package).forEach((x) => closeWindow(x.id, 'taskbar:close-all-of-app'));
  };

  // ← → Home End: çubuktaki düğmeler arasında gezinme (roving odak yerine basit ve tahmin edilebilir: odak zaten düğmelerde).
  const onStripKeyDown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll('[data-taskbar-launcher], [data-taskbar-item]')];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'Home') next = items[0];
    else if (event.key === 'End') next = items[items.length - 1];
    else if (at === -1) next = items[0];
    else next = items[Math.max(0, Math.min(items.length - 1, at + (event.key === 'ArrowRight' ? 1 : -1)))];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  const batteryPercent = batteryInfo?.level ?? 68;

  const hasFullscreenWindow = windows.some((w) => w.fullscreen && !w.minimized);

  useEffect(() => {
    if (hasFullscreenWindow) {
      setSurface(null);
    }
  }, [hasFullscreenWindow]);

  const { isBrowserFullscreen, toggleBrowserFullscreen } = useDesktopFullscreen();

  return (
    <div
      ref={rootRef}
      data-taskbar-root=""
      className={cn(
        'relative h-[50px] w-full shrink-0 z-taskbar select-none transition-all duration-200',
        hasFullscreenWindow && 'hidden'
      )}
      style={{ zIndex: Z_INDEX.taskbar }}
    >
      <nav
        ref={navRef}
        aria-label={tt('taskbar.dex_gorev_cubugu')}
        className="taskbar-surface relative grid h-[50px] w-full grid-cols-[1fr_auto_1fr] items-center border-t border-taskbar-border bg-taskbar px-2.5 mica [--mica-tint:var(--taskbar)] sm:px-3"
      >
        {/* LEFT: Media Player Widget */}
        <div ref={leftRef} className="flex min-w-0 items-center justify-start">
          <MediaWidget
            media={activeMedia}
            playing={isMediaPlaying}
            count={allSessions.length}
            active={surface === 'media'}
            onOpen={() => toggleSurface('media')}
            onToggle={media.toggle}
            onStep={media.step}
            onSeek={(val) => media.seek(activeMedia.id, val)}
          />
        </div>

        {/* CENTER: başlatıcı (<Grip />) | uygulama düğmeleri (44 px, aralık 4 px) · taşanlar "+N" */}
        <TaskbarStrip
          {...{ launcherRef, isLauncherOpen, toggleSurface, onStripKeyDown, allApps, shownApps, hiddenApps, hiddenHasActive, openAppIds, windows,
            settingsFocused, settingsMinimized, unreadByPackage, surface, appMenu, reorder, launchApp, openAppMenu, showPreview,
            schedulePreviewClose, toggleOverflow }}
        />

        {/* RIGHT: sistem tepsisi — 4 grup, aralarında ince ayraç: [masaüstü] · [bağlantı] · [telefon] · [saat].
            Kompakt ölçüler (geometri yorumu: TRAY_PILL): tek düğme 32 px, kapsül 30 px içinde 24 px düğme, simge 16 px. */}
        <TaskbarTray
          {...{ rightRef, surface, quickView, toggleSurface, openQuick, isBrowserFullscreen, toggleBrowserFullscreen, dexQuickOpen, closePreview,
            setSurface, toggleDexQuickPanel, isWifiOn, batteryPercent, batteryInfo, focusActive, focusClock, now, notifications }}
        />

        {/* POPUP SURFACES WITH ANIMATE PRESENCE */}
        <TaskbarPopups
          {...{ panelMotion, surface, setSurface, isLauncherOpen, setLaunchpadOpen, appsRegistry, query, setQuery, launchApp, closeAppEverywhere,
            refreshApps, launcherOpenIds, launcherHandoffIds, allSessions, activeMedia, isMediaPlaying, media, handleOpenMediaApp,
            quickView, setQuickView, isWifiOn, isBtOn, toggleHardwareState, openDex, toggleSurface, now, notifications, setNotifications,
            removeNotification, clearAll, fetchNotifications, focusMinutes, setFocusMinutes, focusActive, focusClock, toggleFocus,
            previewApp, previewAppData, previewAnchorX, previewTimerRef, closePreview, closeTaskbarApp, appMenu, menuWin, windows,
            hasAppSession, menuHasWebPage, menuPageLink, restartMenuApp, closeAllOfApp, dismissAppMenu, hiddenApps, overflowAnchorX }}
        />
      </nav>
      {/* "An app was paused" → multi-app sound? Asked once per run, never takes focus (audioFocus/MultiFocusNudge.jsx). */}
      <MultiFocusNudge sessions={allSessions} />
    </div>
  );
}
