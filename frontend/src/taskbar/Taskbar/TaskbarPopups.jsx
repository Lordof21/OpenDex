import React from 'react';
import { AnimatePresence } from 'framer-motion';

import { useWindowStore } from '../../window/windowStore.js';
import { DEFAULT_FALLBACK_APPS } from '../../desktop/appRegistry.js';

import { DeviceCenter } from '../DeviceCenter.jsx';
import { DeviceLoadPanel } from '../../telemetry/DeviceLoadPanel/DeviceLoadPanel.jsx';
import { MediaCenter } from '../media-center/MediaCenter.jsx';
import { AppLauncher } from '../AppLauncher.jsx';
import { QuickSettings } from '../QuickSettings.jsx';
import { ClockCalendar } from '../ClockCalendar.jsx';
import { HiddenTray } from '../HiddenTray.jsx';
import { WindowPreview } from '../WindowPreview.jsx';
import { TaskbarAppMenu } from '../TaskbarAppMenu.jsx';
import { OverflowPanel } from '../TaskbarOverflow.jsx';
import { appMenuModel } from '../taskbarModel.js';
import { reloadPageWithToast } from '../../window/webReload.js';
import { describeLink, openPageOnPc } from '../../links/pageLinks.js';

/** Everything that opens above the bar: the drawer, the panels, the hover card, the app menu and the overflow list. */
export default function TaskbarPopups({
  panelMotion, surface, setSurface, isLauncherOpen, setLaunchpadOpen, appsRegistry, query, setQuery, launchApp, closeAppEverywhere,
  refreshApps, launcherOpenIds, launcherHandoffIds, allSessions, activeMedia, isMediaPlaying, media, handleOpenMediaApp,
  quickView, setQuickView, isWifiOn, isBtOn, toggleHardwareState, openDex, toggleSurface, now, notifications, setNotifications,
  removeNotification, clearAll, fetchNotifications, focusMinutes, setFocusMinutes, focusActive, focusClock, toggleFocus,
  previewApp, previewAppData, previewAnchorX, previewTimerRef, closePreview, closeTaskbarApp, appMenu, menuWin, windows,
  hasAppSession, menuHasWebPage, menuPageLink, restartMenuApp, closeAllOfApp, dismissAppMenu, hiddenApps, overflowAnchorX,
}) {
  return (
    <AnimatePresence>
      {isLauncherOpen && (
        <AppLauncher
          key="launcher"
          {...panelMotion}
          apps={appsRegistry && appsRegistry.length > 0 ? appsRegistry : DEFAULT_FALLBACK_APPS}
          query={query}
          onQuery={setQuery}
          appsLoaded={appsRegistry.length > 0}
          onLaunch={launchApp}
          onClose={() => {
            setSurface(null);
            setLaunchpadOpen(false);
          }}
          onCloseApp={closeAppEverywhere}
          onRefresh={refreshApps}
          openAppIds={launcherOpenIds}
          handoffAppIds={launcherHandoffIds}
        />
      )}

      {surface === 'media' && (
        <MediaCenter
          key="media"
          {...panelMotion}
          sessions={allSessions}
          activeId={activeMedia?.id}
          playing={isMediaPlaying}
          onSelect={media.select}
          onToggle={media.toggle}
          onStep={media.step}
          onSeek={media.seek}
          onOpenApp={handleOpenMediaApp}
          onPauseAll={media.pauseAll}
        />
      )}

      {surface === 'hidden' && (
        <HiddenTray key="hidden" {...panelMotion} />
      )}

      {surface === 'quick' && (
        <QuickSettings
          key="quick"
          {...panelMotion}
          view={quickView}
          onView={setQuickView}
          wifi={isWifiOn}
          bluetooth={isBtOn}
          onWifi={() => toggleHardwareState('wifi')}
          onBluetooth={() => toggleHardwareState('bluetooth')}
          onDex={openDex}
          onMedia={() => toggleSurface('media')}
        />
      )}

      {surface === 'devices' && (
        <DeviceCenter
          key="devices"
          {...panelMotion}
        />
      )}

      {surface === 'load' && <DeviceLoadPanel key="load" {...panelMotion} />}

      {surface === 'clock' && (
        <ClockCalendar
          key="clock"
          {...panelMotion}
          now={now}
          notifications={notifications}
          onDismiss={(id) => {
            removeNotification(id);
            setNotifications((cur) => cur.filter((item) => item.id !== id));
          }}
          onClear={() => {
            clearAll();
            setNotifications([]);
          }}
          onRefresh={() => {
            fetchNotifications().catch(() => {});
          }}
          onRequestClose={() => setSurface(null)}
          focusMinutes={focusMinutes}
          onFocusMinutes={setFocusMinutes}
          focusActive={focusActive}
          focusClock={focusClock}
          onFocusToggle={toggleFocus}
        />
      )}

      {previewApp && previewAppData && surface === null && (
        <WindowPreview
          key={`preview-${previewApp}`}
          {...panelMotion}
          app={previewAppData}
          anchorX={previewAnchorX}
          onActivate={() => {
            closePreview(); // Windows gibi: önizlemeye basınca kart kapanır, eylem (küçült / geri yükle / öne getir) uygulanır
            launchApp(previewApp);
          }}
          onClose={() => closeTaskbarApp(previewApp)}
          onEnter={() => {
            if (previewTimerRef.current !== null)
              window.clearTimeout(previewTimerRef.current);
          }}
          onLeave={() => closePreview()}
        />
      )}

      {surface === 'appmenu' && appMenu && menuWin && (
        <TaskbarAppMenu
          key={`menu-${appMenu.id}`}
          {...panelMotion}
          name={menuWin.title || menuWin.display_name || menuWin.package || 'Uygulama'}
          model={appMenuModel(menuWin, {
            hasSession: hasAppSession(menuWin),
            sameAppCount: windows.filter((w) => w.package && w.package === menuWin.package).length,
            hasWebPage: menuHasWebPage,
            hasPageLink: Boolean(menuPageLink),
          })}
          anchorX={appMenu.anchorX}
          onToggle={() => launchApp(menuWin.id)}
          // DeX-içi kırpma penceresinde aktarılan şey kaynak Workspace görevidir (title bar ile aynı kural).
          onHandoff={() => useWindowStore.getState().handoffWindowToPhone(menuWin.sourceTaskId || menuWin.id)}
          onReclaim={() => useWindowStore.getState().reclaimWindow(menuWin.id)}
          onRestart={() => restartMenuApp(menuWin.id)}
          onReloadPage={() => reloadPageWithToast(menuWin.id)}
          onOpenOnPc={() => openPageOnPc({ windowId: menuWin.id }, menuPageLink)}
          pageLinkLabel={describeLink(menuPageLink)}
          onClose={() => closeTaskbarApp(menuWin.id)}
          onCloseAll={() => closeAllOfApp(menuWin)}
          onDismiss={dismissAppMenu}
        />
      )}

      {surface === 'overflow' && hiddenApps.length > 0 && (
        <OverflowPanel
          key="overflow"
          {...panelMotion}
          items={hiddenApps}
          anchorX={overflowAnchorX}
          onActivate={(id) => launchApp(id)}
        />
      )}
    </AnimatePresence>
  );
}
