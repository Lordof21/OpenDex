import React from 'react';
import { Grip } from 'lucide-react';


import { TaskbarApp } from '../TaskbarApp.jsx';
import { OverflowButton } from '../TaskbarOverflow.jsx';
import AppIcon from '../../ui/AppIcon.jsx';
import { OpeningRing } from '../../window/OpeningRing.jsx';
import { useWindowStore } from '../../window/windowStore.js';
import { TASKBAR_GAP_PX, TASKBAR_ICON_PX, isWindowActive } from '../taskbarModel.js';
import { t as tt } from '../../i18n/index.js';
import { SETTINGS_TASK_ID } from './taskIds.js';
import { TaskbarButton } from './trayParts.jsx';

/** The middle of the bar: the launcher button, one button per open app, and "+N" for the ones that do not fit. */
export default function TaskbarStrip({
  launcherRef, isLauncherOpen, toggleSurface, onStripKeyDown, allApps, shownApps, hiddenApps, hiddenHasActive, openAppIds, windows,
  settingsFocused, settingsMinimized, unreadByPackage, surface, appMenu, reorder, launchApp, openAppMenu, showPreview,
  schedulePreviewClose, toggleOverflow,
}) {
  const openingApps = useWindowStore((s) => s.openingApps);
  const opening = Object.entries(openingApps).filter(([pkg]) => !allApps.some((app) => app.id === pkg || app.package === pkg));
  return (
    <div
      className="flex min-w-0 items-center justify-center"
      role="toolbar"
      aria-label={tt('taskbar.uygulamalar')}
      aria-orientation="horizontal"
      onKeyDown={onStripKeyDown}
    >
      <div ref={launcherRef} className="hidden items-center min-[430px]:flex">
        <TaskbarButton
          active={isLauncherOpen}
          label={tt('taskbar.uygulamalar')}
          onClick={() => toggleSurface('launcher')}
          data-taskbar-launcher=""
        >
          <Grip />
        </TaskbarButton>
        {/* Sistem girişi ile çalışan pencereler arasında ince ayraç: 6 + 1 + 6 px */}
        {allApps.length > 0 && <span aria-hidden="true" className="mx-1.5 h-6 w-px shrink-0 rounded-full bg-taskbar-border/70" />}
      </div>

      <div className="flex items-center" style={{ gap: TASKBAR_GAP_PX }}>
        {shownApps.map((app, index) => {
          const isAppOpen =
            app.isOpen ??
            (openAppIds.includes(app.id) ||
              windows.some((w) => w.appId === app.id || w.package === app.id));
          const isAppActive =
            app.isActive ??
            (app.id === 'opendex'
              ? settingsFocused && !settingsMinimized
              : windows.some((w) => (w.appId === app.id || w.package === app.id) && isWindowActive(w)));

          return (
            <TaskbarApp
              key={app.id}
              app={app}
              isOpen={isAppOpen}
              isActive={isAppActive}
              isMinimized={Boolean(app.isMinimized)}
              onPhone={Boolean(app.onPhone)}
              badge={app.notifyPackage ? unreadByPackage.get(app.notifyPackage) || 0 : 0}
              menuOpen={surface === 'appmenu' && appMenu?.id === app.id}
              dragging={reorder.draggingId === app.id}
              reorder={app.id === SETTINGS_TASK_ID ? undefined : reorder.bind(app.id, index)}
              style={app.id === SETTINGS_TASK_ID ? undefined : reorder.styleFor(app.id, index)}
              onActivate={() => launchApp(app.id)}
              onMenu={(el) => {
                if (app.id !== SETTINGS_TASK_ID) openAppMenu(app.id, el); // bağlam menüsü bir pencereye bağlıdır; Ayarlar'ın yok
              }}
              onPreview={(el, opts) => showPreview(app.id, el, opts)}
              onLeave={() => schedulePreviewClose(app.id)}
            />
          );
        })}
        {/* Being opened: a button of its own until the window (and its real button) is there. */}
        {opening.map(([pkg, { name }]) => (
          <span key={pkg} role="status" aria-label={tt('open.opening', { name })} data-tooltip={tt('open.opening', { name })} data-taskbar-opening={pkg} className="grid size-[44px] shrink-0 place-items-center">
            <span className="relative grid place-items-center opacity-80">
              <AppIcon pkg={pkg} displayName={name} size={TASKBAR_ICON_PX} />
              <OpeningRing pkg={pkg} />
            </span>
          </span>
        ))}
        {hiddenApps.length > 0 && (
          <OverflowButton
            count={hiddenApps.length}
            open={surface === 'overflow'}
            hasActive={hiddenHasActive}
            onClick={(event) => toggleOverflow(event.currentTarget)}
          />
        )}
      </div>
    </div>
  );
}
