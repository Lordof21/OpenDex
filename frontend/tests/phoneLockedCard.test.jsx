// "Telefonun kilitli" kartı yalnız telefonda UYGULAMA KİLİDİ olan uygulamanın penceresinde: ekran kilitlenince yalnız o yeniden sorar.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';


vi.mock('../src/media/videoDecoder.js', () => ({
  WindowVideoDecoder: class {
    setVisible() {}
    
    connect() {}
    destroy() {}
  },
}));
vi.mock('../src/input/touchInject.js', () => ({
  mapClickToDeviceCoords: () => ({ x: 0, y: 0 }),
  WindowTouchSocket: class {
    connect() { return this; }
    releaseAll() {}
    destroy() {}
  },
}));
vi.mock('../src/window/LatencyHudOverlay.jsx', () => ({ default: () => null }));
vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({}), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({}),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
}));

import VideoCanvas from '../src/window/VideoCanvas.jsx';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN = {
  id: 'w1', package: 'com.game', title: 'Game', x: 0, y: 0, w: 800, h: 600, zIndex: 1, focused: true, minimized: false,
  wsUrl: '/ws/video/w1', deviceW: 800, deviceH: 600,
};

import { handleEvent } from '../src/events/eventStream.js';

const card = () => screen.queryByTestId('phone-locked-overlay');
const phone = (locked) => act(() => { handleEvent({ type: 'device_states_update', payload: { ok: true, states: { phone_locked: locked } } }); });
const lockList = (enabled) => act(() => { handleEvent({ type: 'window_app_lock', payload: { window_id: 'w1', package: 'com.game', enabled } }); });

beforeEach(async () => {
  useWindowStore.setState({ windows: [WIN], nextZ: 2, appLockEnabled: {} });
  await act(async () => { render(<VideoCanvas win={WIN} />); });
});
afterEach(() => { phone(false); cleanup(); });

it('kilidi olmayan (ya da bilinmeyen) uygulamanın penceresinde çıkmaz', () => {
  phone(true);
  expect(card()).toBeNull();
  lockList(false);
  expect(card()).toBeNull();
});

it('uygulama kilidi olanda çıkar, telefon açılınca kalkar', async () => {
  phone(true);
  lockList(true);
  expect(card()).not.toBeNull();
  phone(false);
  await waitFor(() => expect(card()).toBeNull());
});
