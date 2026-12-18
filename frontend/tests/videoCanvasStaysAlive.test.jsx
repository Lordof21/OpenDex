// Ekran görüntüsü ve video kaydı pencerenin canvas'ından alınır. Pencere küçültülünce, telefona aktarılınca ya da uygulama telefonda
// kapanınca yayın çözücüsü yıkılmaz ve canvas boşaltılmaz: yoksa süren kayıt siyaha düşer, alan kaydı "telefon döndü" diye biter.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const decoders = [];
vi.mock('../src/media/videoDecoder.js', () => ({
  WindowVideoDecoder: class {
    setVisible() {}
    constructor(canvas, options) {
      this.canvas = canvas;
      this.options = options;
      this.destroyed = false;
      decoders.push(this);
    }
    connect() {}
    destroy() { this.destroyed = true; }
    onStats() {}
    offStats() {}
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
import WorkspaceCanvas from '../src/window/WorkspaceCanvas.jsx';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN = {
  id: 'w1', package: 'com.game', title: 'Game', x: 0, y: 0, w: 800, h: 600, zIndex: 1, focused: true, minimized: false,
  wsUrl: '/ws/video/w1', deviceW: 800, deviceH: 600,
};
const WORKSPACE = { ...WIN, id: 'eco-workspace', package: null, isEcoWorkspace: true, tasks: [], wsUrl: '/ws/video/anchor' };

beforeEach(() => {
  decoders.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function stillStreamingAfter(Component, win, change) {
  useWindowStore.setState({ windows: [win], nextZ: 2 });
  const view = render(<Component win={win} />);
  const decoder = decoders.at(-1);
  decoder.canvas.width = 800;
  decoder.canvas.height = 600;
  const changed = { ...win, ...change };
  useWindowStore.setState({ windows: [changed] });
  view.rerender(<Component win={changed} />);
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(decoder.destroyed).toBe(false);
  expect(decoders).toHaveLength(1);
  expect([decoder.canvas.width, decoder.canvas.height]).toEqual([800, 600]);
}

describe('pencerenin yayını ve son karesi', () => {
  it('küçültülünce kesilmez', () => stillStreamingAfter(VideoCanvas, WIN, { minimized: true }));
  it('telefona aktarılınca canvas boşalmaz', () => stillStreamingAfter(VideoCanvas, WIN, { handoffToPhone: true }));
  it('uygulama telefonda kapanınca canvas boşalmaz', () => stillStreamingAfter(VideoCanvas, WIN, { appClosedOnPhone: true }));
  it('Çalışma Alanı küçültülünce kesilmez', () => stillStreamingAfter(WorkspaceCanvas, WORKSPACE, { minimized: true }));
});
