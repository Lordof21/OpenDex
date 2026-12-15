// The tray panel: its pure rules, what the main window does with its commands, and that its tabs draw.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/tauriShell.js', () => ({
  isFlyoutWebview: () => false,
  invokeShell: vi.fn().mockResolvedValue(false),
  emitShell: vi.fn().mockResolvedValue(true),
  listenShell: vi.fn(() => () => {}),
}));
vi.mock('@tauri-apps/api/webviewWindow', () => ({ WebviewWindow: { getByLabel: vi.fn().mockResolvedValue(null) } }));   // no window of its own yet
vi.mock('../src/lib/apiToken.js', async (orig) => ({ ...(await orig()), ensureApiToken: vi.fn().mockResolvedValue('t') }));
vi.mock('../src/events/eventStream.js', async (orig) => ({ ...(await orig()), connectEventStream: vi.fn() }));
vi.mock('../src/lib/api.js', async (orig) => ({ ...(await orig()), api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), delete: vi.fn().mockResolvedValue({}) } }));

import { useFlyoutStore } from '../src/flyout/flyoutStore.js';
import { headerLine, needsAttention, targetWindow } from '../src/flyout/flyoutModel.js';
import { runCommand } from '../src/flyout/desktopHost.js';
import { invokeShell } from '../src/lib/tauriShell.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { useSystemStore } from '../src/state/systemStore.js';
import FlyoutApp from '../src/flyout/FlyoutApp.jsx';
import { rankApps } from '../src/taskbar/launcher/launcherModel.js';

const original = useWindowStore.getState();
beforeEach(() => {
  useWindowStore.setState(original, true);
  useFlyoutStore.setState({ tab: 'phone', view: null, search: '', hiddenAt: 0 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('panel rules', () => {
  it('Escape peels the detail view, then the search, then asks to close', () => {
    const store = useFlyoutStore.getState();
    store.setTab('apps');
    store.setSearch('wh');
    store.setView('wifi');
    expect(store.back()).toBe(true);
    expect(useFlyoutStore.getState()).toMatchObject({ view: null, search: 'wh' });
    expect(store.back()).toBe(true);
    expect(useFlyoutStore.getState().search).toBe('');
    expect(store.back()).toBe(false);
  });

  it('opens where it was left and keeps only a fresh search', () => {
    useFlyoutStore.setState({ tab: 'window', search: 'wh', hiddenAt: Date.now() });
    useFlyoutStore.getState().shown();
    expect(useFlyoutStore.getState()).toMatchObject({ tab: 'window', search: 'wh' });     // where it was left
    useFlyoutStore.getState().setView('mixer');
    useFlyoutStore.getState().shown();
    expect(useFlyoutStore.getState()).toMatchObject({ tab: 'window', view: 'mixer' });
    useFlyoutStore.setState({ hiddenAt: Date.now() - 60_000 });
    useFlyoutStore.getState().shown();
    expect(useFlyoutStore.getState().search).toBe('');
  });

  it('header, attention dot and the managed window', () => {
    const device = { model: 'POCO_F7', transport: 'wireless' };
    expect(headerLine({ connectionState: 'connected', device, battery: 74 })).toMatchObject({ title: 'POCO F7', sub: 'Kablosuz · %74', warning: false });
    expect(headerLine({ connectionState: 'reconnecting', device }).warning).toBe(true);
    expect(needsAttention({ battery: { level: 10, is_charging: false }, thermal: 'none' })).toBe(true);
    expect(needsAttention({ battery: { level: 10, is_charging: true }, thermal: 'light' })).toBe(false);
    const windows = [{ id: 'a', zIndex: 5 }, { id: 'b', zIndex: 9 }];
    expect(targetWindow(windows).id).toBe('b');
    expect(targetWindow([...windows, { id: 'c', focused: true }]).id).toBe('c');
    expect(targetWindow([])).toBeNull();
  });
});

describe('search', () => {
  it('finds an app by the first letters of its words', () => {
    const apps = [{ package: 'a', display_name: 'Hesap Makinesi' }, { package: 'b', display_name: 'YT Music' }, { package: 'c', display_name: 'Harita' }];
    expect(rankApps(apps, 'hm').map((a) => a.package)).toEqual(['a']);
    expect(rankApps(apps, 'ytm').map((a) => a.package)).toEqual(['b']);
    expect(rankApps(apps, 'xq')).toEqual([]);
  });
});

describe('commands from the panel', () => {
  it('only the listed store actions run', async () => {
    const closeWindow = vi.fn();
    const openFilesWindow = vi.fn();
    useWindowStore.setState({ closeWindow, openFilesWindow });
    await runCommand({ type: 'store', name: 'closeWindow', args: ['w1'] });
    await runCommand({ type: 'store', name: 'openFilesWindow', args: [] });
    await runCommand({ type: 'nonsense' });
    expect(closeWindow).toHaveBeenCalledWith('w1');
    expect(openFilesWindow).not.toHaveBeenCalled();
  });

  it('OpenDeX’s own apps open on the desktop while DeX is on screen', async () => {
    invokeShell.mockResolvedValueOnce(true);                        // desktop_visible
    const openWindow = vi.fn();
    useWindowStore.setState({ windows: [], openWindow });
    await runCommand({ type: 'openOnDesktop', package: 'com.opendex.files' });
    expect(invokeShell).toHaveBeenCalledWith('show_desktop');
    expect(openWindow).toHaveBeenCalledWith({ package: 'com.opendex.files' });
  });

  it('in window mode they get their own window and the desktop stays away', async () => {
    invokeShell.mockClear();
    invokeShell.mockResolvedValueOnce(false);                       // desktop_visible
    const files = { id: 'files-1', kind: 'files', package: 'com.opendex.files', minimized: false };
    const openWindow = vi.fn(async () => { useWindowStore.setState({ windows: [files] }); });
    useWindowStore.setState({ windows: [], openWindow, focusWindow: vi.fn() });
    await runCommand({ type: 'openOnDesktop', package: 'com.opendex.files' });
    expect(invokeShell).not.toHaveBeenCalledWith('show_desktop');
    expect(useWindowStore.getState().windows[0].popOutRequested).toBe(true);
  });
});

describe('the panel page', () => {
  it('shows connect-only without a phone, and three tabs with one', async () => {
    useSystemStore.setState({ connectionState: 'disconnected' });
    render(<FlyoutApp />);
    expect(screen.queryByRole('tablist')).toBeNull();

    await act(async () => {
      useSystemStore.setState({ connectionState: 'connected', activeDevice: { model: 'POCO', transport: 'usb' }, batteryInfo: { level: 74, is_charging: false } });
    });
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByText('POCO')).toBeTruthy();

    await act(async () => { fireEvent.keyDown(window, { key: '3', ctrlKey: true }); });
    expect(screen.getByText('Açık pencere yok')).toBeTruthy();

    await act(async () => { fireEvent.keyDown(window, { key: 'w' }); });
    expect(useFlyoutStore.getState()).toMatchObject({ tab: 'apps', search: 'w' });
    expect(screen.getByLabelText('Uygulama ara…').value).toBe('w');
  });
});
