// Opening something from the panel: OpenDeX's own apps live on the desktop, phone apps get their own window (or the phone).
import { useLauncherStore } from '../taskbar/launcher/launcherStore.js';
import { isFilesPackage } from '../window/filesWindow.js';
import { UPDATES_PACKAGE } from '../window/updatesWindow.js';
import { invokeShell } from '../lib/tauriShell.js';
import { sendCommand } from './desktopMirror.js';

export function openFromPanel(app, where = 'pc') {
  const pkg = app.package;
  useLauncherStore.getState().recordLaunch(pkg);
  if (pkg === 'com.opendex.settings') return invokeShell('show_desktop', { view: 'settings' });
  if (isFilesPackage(pkg) || pkg === UPDATES_PACKAGE) {
    return sendCommand({ type: 'openOnDesktop', package: pkg });
  }
  if (where === 'pc') invokeShell('flyout_hide');
  return sendCommand({ type: 'open', app: { package: pkg, display_name: app.display_name }, where });
}
