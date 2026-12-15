// Opening something from the panel: phone apps get their own window (or the phone), OpenDeX's own apps too when the DeX
// desktop is not on screen.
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
    invokeShell('flyout_hide');
    return sendCommand({ type: 'openOnDesktop', package: pkg });
  }
  if (where === 'pc') invokeShell('flyout_hide');
  return sendCommand({ type: 'open', app: { package: pkg, display_name: app.display_name }, where });
}
