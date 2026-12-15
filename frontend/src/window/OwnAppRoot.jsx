// OpenDeX's own apps (Files, Updates) in their own OS window (`/?app=files&win=files-1`), for window mode: the DeX desktop
// is not brought up for them. A page of its own, like the tray panel: no desktop, no video, no window store of its own —
// the window lives in the main window's store, which is told when this one is closed (pip/pipBridge.js).
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Minus, Square, X } from 'lucide-react';
import { ensureApiToken } from '../lib/apiToken.js';
import { connectEventStream } from '../events/eventStream.js';
import { installFilesEvents } from '../files/filesEvents.js';
import { useLiveSettings } from '../settings/liveSettings.js';
import { useUpdatesStore } from '../updates/updatesStore.js';
import { logger } from '../lib/logger.js';
import { t } from '../i18n/index.js';
import AppIcon from '../ui/AppIcon.jsx';
import Toasts from '../ui/Toasts.jsx';
import PipResizeGrips from './pip/PipResizeGrips.jsx';
import { sendPipCommand } from './pip/pipBridge.js';
import { closeThisTauriWindow } from './titlebar/useOsWindowController.js';
import { FILES_KIND, FILES_PACKAGE, FILES_TITLE } from './filesWindow.js';
import { UPDATES_KIND, UPDATES_PACKAGE, UPDATES_TITLE } from './updatesWindow.js';

const FilesApp = lazy(() => import('../files/FilesApp.jsx'));
const UpdatesApp = lazy(() => import('../updates/UpdatesApp.jsx'));

const APPS = {
  [FILES_KIND]: { title: FILES_TITLE, package: FILES_PACKAGE, Body: FilesApp },
  [UPDATES_KIND]: { title: UPDATES_TITLE, package: UPDATES_PACKAGE, Body: UpdatesApp },
};

const osWindow = () => import('@tauri-apps/api/window').then((m) => m.getCurrentWindow());
const withOsWindow = (action) => () => { osWindow().then(action).catch(logger.swallow('oswindow', 'pencere işlemi')); };

/** True once the backend answered and the token is in hand. */
function useBackendSession() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      while (alive && !(await ensureApiToken())) await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!alive) return;
      installFilesEvents();
      connectEventStream();
      useUpdatesStore.getState().load();
      setReady(true);
    })();
    return () => { alive = false; };
  }, []);
  return ready;
}

function useWindowFocus() {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);
  return focused;
}

export default function OwnAppRoot({ kind, winId }) {
  const app = APPS[kind] ?? APPS[FILES_KIND];
  const ready = useBackendSession();
  useLiveSettings(ready);
  const focused = useWindowFocus();
  const { Body } = app;

  // The ✕ closes the window for good: the main window drops it from its list, then this page goes.
  const close = async () => {
    await sendPipCommand({ winId, name: 'close' });
    await closeThisTauriWindow();
  };

  const control = 'grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <header data-tauri-drag-region className="flex h-10 shrink-0 select-none items-center gap-2 border-b border-border/70 bg-card pl-3 pr-1">
        <span data-tauri-drag-region className="pointer-events-none flex min-w-0 flex-1 items-center gap-2">
          <AppIcon pkg={app.package} displayName={app.title} size={18} />
          <span className="truncate text-[12.5px] font-semibold">{app.title}</span>
        </span>
        <button type="button" aria-label={t('common.simge_durumuna_kucult')} onClick={withOsWindow((w) => w.minimize())} className={control}>
          <Minus className="size-4" />
        </button>
        <button type="button" aria-label={t('window.ekrani_kapla')} onClick={withOsWindow((w) => w.toggleMaximize())} className={control}>
          <Square className="size-3.5" />
        </button>
        <button type="button" aria-label={t('common.kapat')} onClick={close} className={`${control} hover:!bg-destructive hover:!text-destructive-foreground`}>
          <X className="size-4" />
        </button>
      </header>
      <main className="relative min-h-0 flex-1">
        {ready && (
          <Suspense fallback={null}>
            <Body win={{ id: winId, focused, initialLoc: null }} />
          </Suspense>
        )}
      </main>
      <PipResizeGrips onResize={(direction) => osWindow().then((w) => w.startResizeDragging(direction)).catch(logger.swallow('oswindow', 'boyutlandırma'))} />
      <Toasts />
    </div>
  );
}
