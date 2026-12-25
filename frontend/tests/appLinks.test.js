// Phone apps as Windows apps: what a shortcut or "Send to" asks for, and what is offered for which window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shell = { calls: [], launches: [] };
vi.mock('../src/lib/tauriShell.js', () => ({
  invokeShell: vi.fn(async (command, args) => {
    shell.calls.push([command, args]);
    return command === 'take_launches' ? shell.launches.splice(0) : null;
  }),
  emitShell: vi.fn(async () => true),
  listenShell: vi.fn(() => () => {}),
  isFlyoutWebview: () => false,
}));
const invoke = vi.fn(async () => 'C:\\Users\\x\\Desktop\\a.lnk');
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args) => invoke(...args) }));

import { createShortcut, identifyAppWindow, isPhoneApp } from '../src/links/appLinks.js';
import { connectLaunches, dropWaiting, useLaunchStore, WAITING_MAX, WAITING_MS } from '../src/links/launches.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { isMirrorPackage } from '../src/window/mirrorPackage.js';

const app = (n) => ({ kind: 'open-app', package: `com.example.app${n}`, name: `App ${n}` });
const flush = () => vi.advanceTimersByTimeAsync(0);
const called = (command) => shell.calls.filter(([name]) => name === command).map(([, args]) => args);

let stop = null;
const openApp = vi.fn(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  shell.calls.length = 0;
  shell.launches.length = 0;
  openApp.mockClear();
  invoke.mockClear();
  useLaunchStore.setState({ waiting: [], send: null });
  useSystemStore.setState({ connectionState: 'disconnected', toasts: [] });
});
afterEach(() => {
  stop?.();
  stop = null;
  delete window.__TAURI__;
  vi.useRealTimers();
});

describe('launch requests', () => {
  it('opens at once when the phone is there, one after the other', async () => {
    useSystemStore.setState({ connectionState: 'connected' });
    shell.launches.push(app(1), app(2));
    stop = connectLaunches(openApp);
    await flush();
    expect(openApp.mock.calls.map(([a, where]) => [a.package, a.display_name, where])).toEqual([
      ['com.example.app1', 'App 1', 'window'], ['com.example.app2', 'App 2', 'window'],
    ]);
    expect(called('flyout_show')).toHaveLength(0);
  });

  it('keeps at most three waiting, shows the panel, and opens them on connect', async () => {
    shell.launches.push(app(1), app(1), app(2), app(3), app(4));
    stop = connectLaunches(openApp);
    await flush();
    expect(openApp).not.toHaveBeenCalled();
    expect(useLaunchStore.getState().waiting.map((a) => a.display_name)).toEqual(['App 1', 'App 2', 'App 3']);
    expect(useLaunchStore.getState().waiting).toHaveLength(WAITING_MAX);
    expect(called('flyout_show').length).toBeGreaterThan(0);

    dropWaiting('com.example.app2');
    useSystemStore.setState({ connectionState: 'connected' });
    await flush();
    expect(openApp.mock.calls.map(([a]) => a.package)).toEqual(['com.example.app1', 'com.example.app3']);
    expect(useLaunchStore.getState().waiting).toEqual([]);
  });

  it('forgets the waiting apps after a while', async () => {
    shell.launches.push(app(1));
    stop = connectLaunches(openApp);
    await flush();
    await vi.advanceTimersByTimeAsync(WAITING_MS + 1);
    expect(useLaunchStore.getState().waiting).toEqual([]);
  });

  it('offers "Send to" only while a phone is connected', async () => {
    stop = connectLaunches(openApp);
    expect(called('set_send_to').at(-1)).toEqual({ title: null });
    useSystemStore.setState({ connectionState: 'connected' });
    expect(called('set_send_to').at(-1)).toEqual({ title: 'OpenDeX (telefona)' });
    useSystemStore.setState({ connectionState: 'reconnecting' });
    expect(called('set_send_to')).toHaveLength(2);                 // a short drop does not take the menu entry away
  });

  it('says so when files are sent with no phone there', async () => {
    shell.launches.push({ kind: 'send', paths: ['C:\\a.txt'] });
    stop = connectLaunches(openApp);
    await flush();
    expect(useLaunchStore.getState().send).toEqual({ text: 'Telefon bağlı değil; dosyalar gönderilmedi.', tone: 'error' });
  });
});

describe('four fingers on the phone app', () => {
  it('open the list of apps, never close it, and do nothing without a phone', async () => {
    const isOpen = () => useSystemStore.getState().launchpadOpen;
    useSystemStore.setState({ launchpadOpen: false });
    shell.launches.push({ kind: 'launcher' });
    stop = connectLaunches(openApp);
    await flush();
    expect(isOpen()).toBe(false);
    stop();
    useSystemStore.setState({ connectionState: 'connected' });
    shell.launches.push({ kind: 'launcher' }, { kind: 'launcher' });
    stop = connectLaunches(openApp);
    await flush();
    expect(isOpen()).toBe(true);
    expect(openApp).not.toHaveBeenCalled();
    useSystemStore.setState({ launchpadOpen: false });
  });
});

describe('Windows shortcuts', () => {
  it('are for real phone apps only', () => {
    expect(isPhoneApp('com.whatsapp')).toBe(true);
    // OpenDeX's own app on the phone is an app, not the mirror whose old name it carries.
    for (const pkg of ['com.opendex.phone', 'com.opendex.phone.dev']) {
      expect(isPhoneApp(pkg), pkg).toBe(true);
      expect(isMirrorPackage(pkg), pkg).toBe(false);
    }
    for (const pkg of ['com.opendex.files', 'com.opendex.crop:com.whatsapp', 'com.android.internal.mirror', 'settings', null]) {
      expect(isPhoneApp(pkg), String(pkg)).toBe(false);
    }
  });

  it('writes the shortcut with the name shown in Windows, even when the icon cannot be made', async () => {
    window.__TAURI__ = {};
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await createShortcut({ package: 'com.whatsapp', display_name: 'WhatsApp' }, 'desktop')).toBe(true);
    expect(invoke).toHaveBeenCalledWith('create_app_shortcut', {
      package: 'com.whatsapp', name: 'WhatsApp', title: 'WhatsApp (Telefon)', place: 'desktop',
    });
    vi.unstubAllGlobals();
  });

  it('writes the app\'s icon past the HTTP cache, then identifies the popped-out window', async () => {
    window.__TAURI__ = {};
    // The desktop's <img> cached this address without a CORS header: a cached answer would make the fetch fail.
    const fetchIcon = vi.fn(async () => ({ ok: true, blob: async () => new Blob() }));
    vi.stubGlobal('fetch', fetchIcon);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 128, height: 128 })));
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() });
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((done) => done({ arrayBuffer: async () => new ArrayBuffer(1) }));
    await identifyAppWindow('w2', 'com.android.vending', 'Play Store');
    expect(fetchIcon).toHaveBeenCalledWith(expect.stringContaining('/api/apps/icon-v2/com.android.vending'), { cache: 'no-store' });
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['save_app_icon', 'identify_app_window']);
    context.mockRestore();
    toBlob.mockRestore();
    vi.unstubAllGlobals();
  });

  it('identifies a popped-out window of a phone app, never the desktop\'s own windows', async () => {
    window.__TAURI__ = {};
    await identifyAppWindow('w1', 'com.opendex.files', 'Files');
    expect(invoke).not.toHaveBeenCalled();
  });
});
