import React from 'react';

import { useWindowStore } from '../../window/windowStore.js';
import { refreshAppList } from '../../desktop/appRegistry.js';

import { openOpenDexSettings } from '../../settings/SettingsPanel.jsx';
import { toggleActionFor } from '../taskbarModel.js';
import { SETTINGS_TASK_ID } from './taskIds.js';

/** Opening, focusing and closing what a taskbar button or the app drawer points at. */
export function useTaskbarActions({
  windows, appsRegistry, setAppsRegistry, setSurface, setLaunchpadOpen, closePreview, system,
}) {
  const openWindow = useWindowStore((s) => s.openWindow);
  const focusWindow = useWindowStore((s) => s.focusWindow);
  const minimizeWindow = useWindowStore((s) => s.minimizeWindow);
  const restoreWindow = useWindowStore((s) => s.restoreWindow);
  const closeWindow = useWindowStore((s) => s.closeWindow);
  const {
    settingsOpen, openSettings, settingsMinimized, settingsFocused, restoreSettings, minimizeSettings, focusSettings, closeSettings,
  } = system;

  // Çekmecenin bağlam menüsü: uygulamanın pencerelerini (ve Çalışma Alanı üyesini) kapatır.
  const closeAppEverywhere = (app) => {
    const pkg = app?.package || app?.id;
    if (!pkg) return;
    windows.filter((w) => !w.isEcoWorkspace && w.package === pkg).forEach((w) => closeWindow(w.id, 'launcher'));
    windows
      .filter((w) => w.isEcoWorkspace)
      .flatMap((w) => w.tasks || [])
      .filter((task) => task.package === pkg)
      .forEach((task) => useWindowStore.getState().closeWorkspaceTask?.(task.windowId));
  };

  // Çekmecenin "yenile" düğmesi: yeni ve kaldırılan uygulamaları tek geçişte yakalar (RegistryDiff).
  const refreshApps = async () => {
    const diff = await refreshAppList();
    if (diff?.all_apps?.length) setAppsRegistry(diff.all_apps);
    return diff;
  };

  const launchApp = async (appOrId) => {
    setSurface(null);
    setLaunchpadOpen(false);
    // OpenDeX Ayarları bir telefon uygulaması değil, ön yüzün kendi paneli: başlatıcıdan bir uygulama NESNESİ olarak da gelir
    // (`com.opendex.settings`) ve `openWindow`'a düşerse arka uç onu telefonda açmaya çalışır. Görev çubuğu simgesi (dize) açıkken
    // tıklanınca küçültür; başlatıcıdan açmak yalnız açar / geri yükler / öne getirir.
    const isSettingsEntry = typeof appOrId === 'string'
      ? appOrId === 'opendex' || appOrId === 'settings'
      : appOrId?.package === 'com.opendex.settings';
    if (isSettingsEntry) {
      if (settingsOpen) {
        if (settingsMinimized) restoreSettings();
        else if (settingsFocused && typeof appOrId === 'string') minimizeSettings();
        else focusSettings();
      } else {
        openSettings();
        openOpenDexSettings();
      }
      return;
    }
    if (typeof appOrId === 'string') {
      const existingWin = windows.find(
        (w) => w.appId === appOrId || w.package === appOrId || w.id === appOrId
      );
      if (existingWin) {
        // Windows davranışı: küçültülmüşse geri yükle · ön plandaysa küçült · arkada kalmışsa öne getir (taskbarModel.toggleActionFor).
        const action = toggleActionFor(existingWin);
        if (action === 'restore') restoreWindow(existingWin.id);
        else if (action === 'minimize') minimizeWindow(existingWin.id);
        else focusWindow(existingWin.id);
        return;
      }

      // Check if task exists inside Eco Workspace container
      const ecoContainer = windows.find((w) => w.isEcoWorkspace);
      const ecoTask = ecoContainer?.tasks?.find(
        (t) => t.windowId === appOrId || t.package === appOrId
      );
      if (ecoTask && ecoContainer) {
        if (ecoContainer.minimized) {
          restoreWindow(ecoContainer.id);
        } else {
          focusWindow(ecoContainer.id);
        }
        useWindowStore.getState().focusWorkspaceTask(ecoTask.windowId);
        useWindowStore.getState().verifyWorkspaceTask(ecoTask.windowId);
        return;
      }

      const regApp = appsRegistry.find((a) => a.package === appOrId) || {
        package: appOrId,
        display_name: appOrId,
      };
      await openWindow(regApp);
    } else {
      await openWindow(appOrId);
    }
  };

  const closeTaskbarApp = (id) => {
    closePreview();
    if (id === SETTINGS_TASK_ID) {
      closeSettings();
      return;
    }
    const targetWin = windows.find((w) => w.id === id || w.appId === id || w.package === id);
    if (targetWin) closeWindow(targetWin.id, 'taskbar');
  };

  return { closeAppEverywhere, refreshApps, launchApp, closeTaskbarApp, closeWindow };
}
