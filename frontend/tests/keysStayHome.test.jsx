// A key belongs to one place. A dialog, a menu or a card that is open takes its own; what is chosen on the desktop answers only while no
// window has the keyboard; and a window whose app is on the phone sends nothing to its empty screen.
import React, { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn(), put: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({}),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
  getAppLayout: vi.fn().mockResolvedValue(null),
  saveAppLayout: vi.fn().mockResolvedValue({}),
}));
const APPS = vi.hoisted(() => [{ package: 'com.android.chrome', display_name: 'Chrome' }, { package: 'com.whatsapp', display_name: 'WhatsApp' }]);
vi.mock('../src/desktop/appRegistry.js', async (orig) => ({
  ...(await orig()), fetchAppList: vi.fn().mockResolvedValue(APPS), refreshAppList: vi.fn().mockResolvedValue(APPS),
}));

import { api } from '../src/lib/api.js';
import { saveAppLayout } from '../src/settings/settingsApi.js';
import Desktop from '../src/desktop/Desktop/Desktop.jsx';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useSystemStore } from '../src/state/systemStore.js';
import { usePhoneKeyboard } from '../src/window/phoneInput.js';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN = { id: 'w1', package: 'com.whatsapp', title: 'WhatsApp', x: 0, y: 0, w: 400, h: 600, zIndex: 1, focused: true, minimized: false };

function Surface({ children }) {
  const canvasRef = useRef(null);
  const touchRef = useRef(null);
  usePhoneKeyboard({ canvasRef, touchRef, targetId: 'w1', owns: () => true, game: () => ({ game: true }) });
  return <section role="dialog" data-window-frame-id="w1"><button type="button">başlık</button><canvas ref={canvasRef} />{children}</section>;
}
const keysSent = () => api.post.mock.calls.filter(([path]) => path === '/api/input/key');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.post.mockResolvedValue({ ok: true });
  useSystemStore.setState({ toasts: [], launchpadOpen: false });
  useWindowStore.setState({ windows: [{ ...WIN }], nextZ: 5 });
});
afterEach(cleanup);

describe('an open dialog, menu or card has the keyboard', () => {
  it.each([
    ['dialog', { role: 'dialog' }], ['menu', { role: 'menu' }], ['card', { role: 'alertdialog' }],
  ])('Enter and the arrows stay in a %s', (_what, props) => {
    render(<Surface><div {...props}><button type="button">Kapat</button></div></Surface>);
    const button = screen.getByRole('button', { name: 'Kapat' });
    button.focus();
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);        // not swallowed: the browser presses the button
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    fireEvent.keyDown(button, { key: 'Tab' });
    expect(keysSent()).toHaveLength(0);
  });

  it('a question over everything takes them wherever the focus is', () => {
    const view = render(<><Surface /><div role="dialog" aria-modal="true" /></>);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(keysSent()).toHaveLength(0);
    view.rerender(<Surface />);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(keysSent()).toHaveLength(1);
  });

  it('the window itself is no such dialog, and a preview inside another window concerns nobody else', () => {
    render(<><Surface /><section role="dialog" data-window-frame-id="files"><div role="dialog" aria-modal="true" /></section></>);
    fireEvent.keyDown(screen.getByRole('button', { name: 'başlık' }), { key: 'a' });
    expect(keysSent()).toHaveLength(1);
  });
});

describe('an icon chosen on the desktop', () => {
  const desktop = async () => {
    render(<ThemeProvider><Desktop /></ThemeProvider>);
    return screen.findByRole('button', { name: 'Chrome' }, { timeout: 4000 });
  };
  const choose = (icon) => {
    fireEvent.pointerDown(icon, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(icon, { button: 0, pointerId: 1 });
    fireEvent.click(icon, { detail: 1 });
  };

  it('answers Enter, but not once a window is in front again', async () => {
    const openWindow = vi.fn().mockResolvedValue('x');
    useWindowStore.setState({ openWindow });
    const icon = await desktop();
    choose(icon);
    expect(useWindowStore.getState().windows[0].focused).toBe(false);      // the desktop has the keyboard now, as in Windows
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(openWindow).toHaveBeenCalledTimes(1);

    act(() => { useWindowStore.getState()._bumpFocus('w1'); });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(openWindow).toHaveBeenCalledTimes(1);
  });

  it('a double click opens it once', async () => {
    const openWindow = vi.fn().mockResolvedValue('x');
    useWindowStore.setState({ openWindow });
    const icon = await desktop();
    choose(icon);
    fireEvent.click(icon, { detail: 2 });
    fireEvent.doubleClick(icon);
    expect(openWindow).toHaveBeenCalledTimes(1);
  });

  it('says so when the layout could not be saved', async () => {
    saveAppLayout.mockRejectedValue(new Error('disk dolu'));
    await desktop();
    await vi.waitFor(() => expect(useSystemStore.getState().toasts.map((toast) => toast.message).join()).toMatch(/kaydedilemedi: disk dolu/));
  });
});
