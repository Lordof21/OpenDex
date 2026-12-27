// What the app-lock overlay's buttons do (AppLockOverlay stays presentational): take the window back from the lock, wake the
// phone's screen, ask for the lock again, or just hide the overlay. Every failure is logged and told to the user.

import { api } from '../../lib/api.js';
import { logger } from '../../lib/logger.js';
import { newOpId } from '../../lib/opId.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useWindowStore } from '../windowStore.js';
import { t } from '../../i18n/index.js';

const toast = (message) => useSystemStore.getState().pushToast?.(message);
const reason = (err) => err?.message || String(err);

/** Starts a logged operation: `run(log, opId)`; a throw is logged as `<name>_failed` and handed to `onError`. */
async function operation(name, fields, run, onError) {
  const op = newOpId();
  const log = logger.withOp(op);
  log.info('applock', `${name}_clicked`, fields);
  try {
    await run(log, op);
  } catch (err) {
    log.error('applock', `${name}_failed`, { ...fields, error: reason(err) });
    onError(err);
  }
}

/** The handlers for `win`'s <AppLockOverlay>. */
export function appLockHandlers(win) {
  const fields = { windowId: win.id, package: win.package };
  return {
    // The card goes when the app is back, not before: a refusal would leave a black window with nothing to press.
    onReclaim: () => operation('reclaim', fields, async (log, opId) => {
      await api.post('/api/windows/reclaim', { window_id: win.id }, { opId });
      useWindowStore.getState().setAppLock(win.package, false);
    }, (err) => toast(t('window.geri_alinamadi_value', { value: err?.message || t('common.bilinmeyen_hata') }))),
    onWakeDevice: () => operation('wake', fields, (log, opId) => api.post('/api/device/unlock', undefined, { opId }),
      () => toast(t('window.telefon_ekrani_uyandirilamadi'))),
    // "Kilidi yeniden iste": backend uygulamayı zorla durdurup taze başlatır → kilit yeniden sorulur.
    onRetryPrompt: () => operation('retry', fields, async (log, opId) => {
      const started = Date.now();
      const res = await api.post('/api/windows/applock/retry', { window_id: win.id }, { opId });
      if (res?.ok) {
        log.info('applock', 'retry_accepted', { ...fields, ms: Date.now() - started });
      } else {
        log.warn('applock', 'retry_rejected', { ...fields, res });
        toast(t('window.kilit_yeniden_istenemedi_pencereyi'));
      }
    }, () => toast(t('window.kilit_yeniden_istenemedi_pencereyi'))),
    // The lock's own page moves to the phone's screen, where a PIN can be typed; the app comes back to the window once it is unlocked.
    onEnterOnPhone: () => operation('on_phone', fields, async (log, opId) => {
      const res = await api.post('/api/windows/applock/retry', { window_id: win.id, on_phone: true }, { opId });
      if (!res?.ok) throw new Error('rejected');
    }, () => toast(t('window.kilit_yeniden_istenemedi_pencereyi'))),
    onDismiss: () => useWindowStore.getState().setAppLock(win.package, false),
  };
}
