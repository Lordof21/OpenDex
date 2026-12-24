// Opening an app from a surface (desktop, drawer, taskbar, folder): the store opens it, a failure is told once with a way to
// try again. While the backend is working the app is in `openingApps` (lifecycleSlice): that is what the surfaces draw.
import { useWindowStore } from './windowStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { t } from '../i18n/index.js';

export async function openApp(app, options) {
  try {
    return await useWindowStore.getState().openWindow(app, options);
  } catch (err) {
    useSystemStore.getState().pushToast(err?.detail || err?.message || t('desktop.pencere_acilamadi'), {
      tone: 'error',
      title: app.display_name,
      durationMs: 9000,
      actionLabel: t('startup.yeniden_dene'),
      onClick: () => openApp(app, options),
    });
    return undefined;
  }
}
