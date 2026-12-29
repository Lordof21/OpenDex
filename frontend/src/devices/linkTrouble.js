// What stands between OpenDeX and the phone, in the user's words, and the one button for it.
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';

/** After this long nobody believes a wheel that turns: then it is said what to do. */
export const LONG_MS = 30000;

/** The key of the sentence. `devices`: the device state's list, where the lost phone stays with the way it came by. */
export function whatToDo(devices) {
  const list = devices || [];
  if (list.some((device) => device.state === 'unauthorized')) return 'link.allow_on_phone';
  const serial = list.find((device) => device.is_active)?.serial || '';
  if (serial.startsWith('127.0.0.1:')) return 'link.open_app';
  if (serial.includes(':')) return 'link.same_wifi';
  return serial ? 'link.check_cable' : 'link.waits';
}

/** Windows of the phone that are on their way back. One on the phone or in the taskbar is not waited for. */
export function countReturning(windows) {
  return windows.filter((win) => win.frozen && win.freezeReason === 'link' && !win.minimized && !win.handoffToPhone).length;
}

/** The backend tries everything at once and answers before it is done; the device state tells the rest. */
export async function repair() {
  try {
    await api.post('/api/device/repair', {});
  } catch (err) {
    logger.warn('devices', 'repair', err);
  }
}
