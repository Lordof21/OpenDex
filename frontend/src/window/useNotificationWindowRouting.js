// Shared "tap a notification -> route to the right window" logic, used by the notification drawer, heads-up toasts
// (notifications/HeadsUpToast.jsx) and the phone's notifications in Windows (flyout/desktopHost.js, openFromNotification).
//
// An app hosted as a task INSIDE the Eco Workspace container has no top-level window of its own (the container's `package` is
// null — see workspaceSlice.js), so the container's tasks[] are searched too; otherwise a tap would open a second window.

import { useWindowStore } from './windowStore.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { resolveAppDisplayName } from '../desktop/appRegistry.js';

function findWindow(pkg) {
  const { windows } = useWindowStore.getState();
  const own = windows.find((w) => w.package === pkg);
  if (own) return { win: own, task: null };
  const container = windows.find((w) => w.isEcoWorkspace);
  const task = container?.tasks?.find((t) => t.package === pkg);
  return task ? { win: container, task } : null;
}

/** Brings the notification's app window forward, opening one if there is none. Resolves the window's id (null if it was refused). */
export async function routeNotificationToWindow(itemOrPkg) {
  const item = typeof itemOrPkg === 'object' && itemOrPkg ? itemOrPkg : null;
  const pkg = item ? item.package : itemOrPkg;
  if (!pkg) return null;

  const found = findWindow(pkg);
  if (!found) {
    const displayName = resolveAppDisplayName(pkg, item?.app_name || item?.title);
    await useWindowStore.getState().openWindow({ package: pkg, display_name: displayName }, { auto_start_app: false, maximized: false });
    return findWindow(pkg)?.win.id ?? null;
  }

  const { win, task } = found;
  const store = useWindowStore.getState();
  if (win.minimized) await store.restoreWindow(win.id);
  else store.focusWindow(win.id);
  if (task) store.focusWorkspaceTask(task.windowId);
  window.dispatchEvent(new CustomEvent('opendex:highlight-window', { detail: { id: win.id } }));
  return win.id;
}

export function useNotificationWindowRouting() {
  return async function openWindowForNotification(itemOrPkg) {
    const item = typeof itemOrPkg === 'object' && itemOrPkg ? itemOrPkg : null;
    const pkg = item ? item.package : itemOrPkg;
    if (!pkg) return;
    await routeNotificationToWindow(itemOrPkg);
    // Deep navigation into the exact message / conversation, through the notification's own intent.
    await useNotificationStore.getState().openNotificationItem(item || { package: pkg });
  };
}
