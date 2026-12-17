import React from 'react';


import { isWindowActive } from '../taskbarModel.js';
import { iconPackageOf } from '../../window/workspacePackage.js';
import { t as tt } from '../../i18n/index.js';
import { BUILTIN_TASKBAR_APPS, SETTINGS_TASK_ID } from './taskIds.js';

/** What the taskbar shows for the current windows: the open ids, the ids the app drawer marks, and one entry per button. */
export function buildTaskbarItems({ windows, settingsOpen, settingsFocused, settingsMinimized }) {
  // Combine builtin pinned apps + running window apps
  const openAppIds = windows.map((w) => w.appId || w.package || w.id);
  // Çekmece için: Çalışma Alanı üyeleri de açık sayılır, Ayarlar kendi paket adıyla, telefona devredilenler ayrıca.
  const launcherOpenIds = [
    ...windows.filter((w) => !w.isEcoWorkspace).map((w) => w.appId || w.package || w.id),
    ...windows.flatMap((w) => (w.isEcoWorkspace ? (w.tasks || []).map((task) => task.package) : [])),
    ...(settingsOpen ? ['com.opendex.settings'] : []),
  ].filter(Boolean);
  const launcherHandoffIds = [
    ...windows.filter((w) => w.handoffToPhone).map((w) => w.package),
    ...windows.flatMap((w) => (w.isEcoWorkspace ? (w.tasks || []).filter((task) => task.handoffToPhone).map((task) => task.package) : [])),
  ].filter(Boolean);
  if (settingsOpen) openAppIds.push('opendex');

  const visibleBuiltins = BUILTIN_TASKBAR_APPS.filter(
    (app) => app.pinned || openAppIds.includes(app.id) || openAppIds.includes(app.package)
  );

  // Dynamic window items for non-builtin windows
  const dynamicWindowApps = windows
    .filter(
      (w) =>
        !visibleBuiltins.some(
          (vb) => vb.id === w.id || vb.package === (w.package || w.appId)
        )
    )
    .map((w) => ({
      id: w.id,
      // İkon anahtarı: Çalışma Alanı kabının paketi yoktur → özel ikon (window/workspacePackage.js); diğerleri kendi paketi.
      package: iconPackageOf(w) || w.id,
      name: w.title || w.display_name || w.package || tt('taskbar.uygulama'),
      category: tt('taskbar.uygulama'),
      pinned: false,
      isOpen: true,
      isActive: isWindowActive(w),
      isMinimized: Boolean(w.minimized),
      onPhone: Boolean(w.handoffToPhone),
      notifyPackage: w.package || null, // rozet: bildirimler gerçek paket adıyla gelir (ikon anahtarı farklı olabilir)
      windowTitle: w.title,
    }));

  // Sıra = pencere dizisinin sırası (açılış sırası; yalnız kullanıcı sürükleyince değişir). Tümü listelenir: sığmayanlar "+N" listesine gider.
  // OpenDeX Ayarları pencere deposunda değil sistem deposundadır (`settingsOpen`): görev çubuğunda yine açık bir görev gibi görünür
  // (simge, açık/etkin göstergesi, küçültülünce soluk). Başlatıcı/masaüstü simgesi aynı `launchApp('opendex')` yolunu kullanır.
  const settingsApp = settingsOpen
    ? {
        id: SETTINGS_TASK_ID,
        package: 'com.opendex.settings',
        name: tt('common.opendex_ayarlari'),
        category: tt('taskbar.uygulama'),
        pinned: false,
        isOpen: true,
        isActive: settingsFocused && !settingsMinimized,
        isMinimized: settingsMinimized,
        onPhone: false,
        notifyPackage: null,
        windowTitle: tt('common.opendex_ayarlari'),
      }
    : null;
  const allApps = [...visibleBuiltins, ...dynamicWindowApps, ...(settingsApp ? [settingsApp] : [])];
  return { openAppIds, launcherOpenIds, launcherHandoffIds, allApps };
}
