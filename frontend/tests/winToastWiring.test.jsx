// The seams around the controller: the hook that switches it on and off, the click that opens the app at the message, OpenDeX's
// own chime, and the settings rows.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';

const invoke = vi.fn();
const shell = vi.fn();
const popOutWindows = [];
let tauri = true;
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a) => invoke(...a) }));
vi.mock('@tauri-apps/api/webviewWindow', () => ({ WebviewWindow: { getByLabel: async (label) => { popOutWindows.push(label); return { unminimize() {}, setFocus() {} }; } } }));
vi.mock('../src/lib/isTauri.js', () => ({ inTauri: () => tauri }));
vi.mock('../src/lib/tauriShell.js', async (importOriginal) => ({
  ...(await importOriginal()),
  invokeShell: (...a) => shell(...a),
  listenShell: () => () => {},
}));
vi.mock('../src/links/appLinks.js', async (importOriginal) => ({ ...(await importOriginal()), ensureIcon: () => Promise.resolve() }));
const openExternal = vi.fn();
vi.mock('../src/lib/openExternal.js', async (importOriginal) => ({ ...(await importOriginal()), openExternal: (...a) => openExternal(...a) }));
const chime = vi.fn();
vi.mock('../src/notifications/NotificationSound.js', () => ({ playNotificationEarcon: () => chime() }));

import { setExternalAnnouncer, useNotificationStore } from '../src/state/notificationStore.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { openFromNotification } from '../src/flyout/desktopHost.js';
import { controllerFor, useWindowsToasts } from '../src/winToasts/useWindowsToasts.js';
import WindowsGroup from '../src/settings/WindowsGroup.jsx';

const item = { id: 'a1', package: 'com.whatsapp', app_name: 'WhatsApp', android_key: 'k1', title: 'Ahmet', text: 'Selam' };
const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

beforeEach(() => {
  tauri = true;
  invoke.mockReset().mockResolvedValue(true);
  shell.mockReset().mockResolvedValue(null);
  chime.mockReset();
  popOutWindows.length = 0;
  setExternalAnnouncer(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('"PC\'de aç" in the notification\'s "..." menu', () => {
  const page = 'https://www.reddit.com/r/hukuk/comments/1ypd3o1/x/';
  const reddit = { ...item, id: 'r1', package: 'com.reddit.frontpage', app_name: 'Reddit', category: 'msg', kind: 'normal', actions: [], fresh: true, web_url: page };
  let openItem;

  beforeEach(() => {
    vi.useFakeTimers();
    openExternal.mockReset().mockResolvedValue(true);
    openItem = vi.fn();
    useNotificationStore.setState({ notifications: [{ ...reddit, read: false }], openNotificationItem: openItem });
  });
  afterEach(() => vi.useRealTimers());

  const up = async () => {
    const controller = controllerFor({ current: false });
    controller.onBackendEvent({ type: 'notification_received', payload: reddit });
    await vi.advanceTimersByTimeAsync(500);
    return controller;
  };

  it('is put up with the entry, and choosing it opens the page in the browser and reads the notification', async () => {
    const controller = await up();
    const shown = invoke.mock.calls.find(([command]) => command === 'win_toast_show')[1].spec;
    expect(shown.contextActions).toEqual([{ id: 'open_pc', label: "PC'de aç (reddit.com)" }, { id: 'mute_app', label: 'Reddit burada çıkmasın' }]);
    await controller.onShellEvent({ id: 'r1', action: 'open_pc' });
    await vi.advanceTimersByTimeAsync(0);
    expect(openExternal).toHaveBeenCalledWith(page);
    expect(useNotificationStore.getState().notifications[0].read).toBe(true);
    expect(openItem).not.toHaveBeenCalled(); // no DeX window, no deep navigation
    controller.dispose();
  });

  it('a browser that could not be asked leaves the notification unread', async () => {
    openExternal.mockResolvedValue(false);
    const controller = await up();
    await controller.onShellEvent({ id: 'r1', action: 'open_pc' });
    await vi.advanceTimersByTimeAsync(0);
    expect(useNotificationStore.getState().notifications[0].read).toBe(false);
    controller.dispose();
  });
});

describe('a click on the Windows notification', () => {
  let order;
  let openItem;
  let openWindow;

  beforeEach(() => {
    order = [];
    openItem = vi.fn(async () => { order.push('navigate'); });
    openWindow = vi.fn(async (app) => {
      order.push('open-window');
      useWindowStore.setState({ windows: [{ id: 'w1', package: app.package }] });
    });
    useWindowStore.setState({ windows: [], openWindow, focusWindow: vi.fn(), restoreWindow: vi.fn() });
    useNotificationStore.setState({ openNotificationItem: openItem });
  });

  const desktopIs = (visible) => shell.mockImplementation(async (cmd) => {
    order.push(cmd);
    return cmd === 'desktop_visible' ? visible : null;
  });

  it('opens the app without its home page and then goes to the message', async () => {
    desktopIs(true);
    await openFromNotification(item);
    expect(openWindow).toHaveBeenCalledWith(expect.objectContaining({ package: 'com.whatsapp' }), expect.objectContaining({ auto_start_app: false }));
    expect(order).toEqual(['desktop_visible', 'show_desktop', 'bring_to_front', 'open-window', 'navigate']);
    expect(openItem).toHaveBeenCalledWith(item);
  });

  it('with the DeX desktop away, the app gets its own window and the desktop stays away', async () => {
    desktopIs(false);
    await openFromNotification(item);
    expect(order).not.toContain('show_desktop');
    expect(order.at(-1)).toBe('navigate');
  });

  it('an app that is already open is not opened a second time', async () => {
    desktopIs(true);
    useWindowStore.setState({ windows: [{ id: 'w7', package: 'com.whatsapp' }] });
    await openFromNotification(item);
    expect(openWindow).not.toHaveBeenCalled();
    expect(useWindowStore.getState().focusWindow).toHaveBeenCalledWith('w7');
    expect(openItem).toHaveBeenCalledTimes(1);
  });

  it('an app living in the Workspace is brought forward there', async () => {
    desktopIs(true);
    const focusWorkspaceTask = vi.fn();
    useWindowStore.setState({ focusWorkspaceTask, windows: [{ id: 'ws', package: null, isEcoWorkspace: true, tasks: [{ package: 'com.whatsapp', windowId: 't3' }] }] });
    await openFromNotification(item);
    expect(openWindow).not.toHaveBeenCalled();
    expect(focusWorkspaceTask).toHaveBeenCalledWith('t3');
  });
});

describe('OpenDeX’s own chime', () => {
  const arrive = () => useNotificationStore.getState().addNotification({ id: 'n1', category: 'msg', title: 'Ahmet', text: 'Selam' });
  beforeEach(() => useNotificationStore.setState({ soundEnabled: true, notifications: [], activeToasts: [] }));

  it('plays as always without Windows notifications', () => {
    arrive();
    expect(chime).toHaveBeenCalled();
  });

  it('is quiet while Windows announces the notification', () => {
    setExternalAnnouncer(() => true);
    arrive();
    expect(chime).not.toHaveBeenCalled();
  });

  it('plays when OpenDeX is in front, where Windows stays quiet', () => {
    setExternalAnnouncer(() => false);
    arrive();
    expect(chime).toHaveBeenCalled();
  });
});

describe('useWindowsToasts', () => {
  const clears = () => invoke.mock.calls.filter(([cmd]) => cmd === 'win_toast_clear').length;

  it.each([['the settings are not read yet', undefined], ['the setting is off', false]])('does nothing while %s', async (_name, enabled) => {
    renderHook(() => useWindowsToasts(true, enabled, false));
    await settle();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('does nothing in a browser', async () => {
    tauri = false;
    renderHook(() => useWindowsToasts(true, true, false));
    await settle();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('switching it off takes every notification off Windows', async () => {
    const hook = renderHook(({ on }) => useWindowsToasts(true, on, false), { initialProps: { on: true } });
    await settle();
    expect(clears()).toBe(0);
    hook.rerender({ on: false });
    await settle();
    expect(clears()).toBe(1);
  });

  it('works under StrictMode’s double mount', async () => {
    const hook = renderHook(() => useWindowsToasts(true, true, false), { wrapper: React.StrictMode });
    await settle();
    expect(invoke).toHaveBeenCalledWith('win_toasts_enabled', undefined);
    hook.unmount();
  });
});

describe('the settings rows', () => {
  const actions = { toggle: vi.fn() };
  const view = (over = {}) => render(<WindowsGroup actions={actions} values={{ windowsSearch: false, windowsNotifications: false, windowsNotificationsHide: false, ...over }} />);
  beforeEach(() => actions.toggle.mockReset());

  it('off by default, and "hide the content" is not offered until it is on', () => {
    view();
    expect(screen.getByText('Telefon bildirimleri Windows’ta çıksın')).toBeTruthy();
    expect(screen.queryByText('İçeriği gizle')).toBeNull();
  });

  it('on: "hide the content" is there', () => {
    view({ windowsNotifications: true });
    expect(screen.getByText('İçeriği gizle')).toBeTruthy();
  });

  it('says so when Windows has its notifications switched off, with the way to switch them on', async () => {
    shell.mockImplementation(async (cmd) => (cmd === 'win_toasts_enabled' ? false : null));
    view({ windowsNotifications: true });
    await settle();
    fireEvent.click(screen.getByText('Windows ayarını aç'));
    expect(shell).toHaveBeenCalledWith('win_toasts_open_settings');
  });

  it.each([['the feature is off', false], ['the feature is on', true]])('the way to Windows’ notification settings is there while %s', async (_name, on) => {
    shell.mockImplementation(async (cmd) => (cmd === 'win_toasts_enabled' ? true : null));
    view({ windowsNotifications: on });
    await settle();
    fireEvent.click(screen.getByText('Windows ayarını aç'));
    expect(shell).toHaveBeenCalledWith('win_toasts_open_settings');
  });

  it('with the warning up there is still only one such button', async () => {
    shell.mockImplementation(async (cmd) => (cmd === 'win_toasts_enabled' ? false : null));
    view({ windowsNotifications: true });
    await settle();
    expect(screen.getAllByText('Windows ayarını aç')).toHaveLength(1);
  });

  it('no such button in a browser', () => {
    tauri = false;
    view();
    expect(screen.queryByText('Windows ayarını aç')).toBeNull();
  });

  it.each([['Windows has them on', true], ['the shell did not answer', null]])('no warning when %s', async (_name, answer) => {
    shell.mockResolvedValue(answer);
    view({ windowsNotifications: true });
    await settle();
    expect(screen.queryByText('Windows bildirimleri kapalı')).toBeNull();
  });
});
