// Files dragged from Explorer: packages are installed, other files go to the window's app or to the phone's inbox.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendToPhone = vi.fn();
vi.mock('../src/links/launches.js', () => ({ sendToPhone: (...args) => sendToPhone(...args) }));
vi.mock('../src/files/tauriBridge.js', () => ({
  grantPaths: vi.fn(async (paths) => paths.map((path) => ({ path }))),
  listenExternalDrops: vi.fn(async () => () => {}),
}));

import { api } from '../src/lib/api.js';
import { handleDrop, windowAt } from '../src/drops/appDrop.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';

const toasts = () => useSystemStore.getState().toasts.map((toast) => toast.message ?? toast.text);

beforeEach(() => {
  sendToPhone.mockClear();
  useSystemStore.setState({ connectionState: 'connected', toasts: [] });
  useWindowStore.setState({ windows: [{ id: 'w1', package: 'com.whatsapp', title: 'WhatsApp' }, { id: 'f1', package: 'com.opendex.files' }] });
});

describe('dropped files', () => {
  it('installs packages and shares the rest with the window\'s app', async () => {
    const post = vi.spyOn(api, 'post').mockImplementation(async (path) => (path === '/api/apps/install'
      ? { ok: false, code: 'user_restricted', phone_path: '/sdcard/Download/OpenDeX/a.apk' }
      : { ok: true, code: 'shared', phone_path: 'x' }));
    await handleDrop(['C:\\a.apk', 'C:\\b.jpg'], 'w1');
    expect(post.mock.calls).toEqual([
      ['/api/apps/install', { path: 'C:\\a.apk' }],
      ['/api/windows/share', { window_id: 'w1', path: 'C:\\b.jpg' }],
    ]);
    expect(toasts().join(' ')).toContain('USB ile kurulumu engelliyor');
    expect(sendToPhone).not.toHaveBeenCalled();
  });

  it('sends other files to the phone from the desktop and from OpenDeX\'s own windows', async () => {
    await handleDrop(['C:\\b.jpg'], null);
    await handleDrop(['C:\\c.jpg'], 'f1');
    expect(sendToPhone.mock.calls).toEqual([[['C:\\b.jpg']], [['C:\\c.jpg']]]);
  });

  it('leaves the Files window to its own drops', () => {
    document.body.innerHTML = '<div data-files-root><span id="a"></span></div><div data-window-frame-id="w1"><span id="b"></span></div>';
    document.elementFromPoint = vi.fn(() => document.getElementById('a'));
    expect(windowAt(1, 1)).toBeUndefined();
    document.elementFromPoint = vi.fn(() => document.getElementById('b'));
    expect(windowAt(1, 1)).toBe('w1');
    document.elementFromPoint = vi.fn(() => document.body);
    expect(windowAt(1, 1)).toBeNull();
  });
});
