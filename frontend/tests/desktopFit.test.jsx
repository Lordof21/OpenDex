// A window must stay reachable when the desktop is smaller than the place it stands at: another monitor, a lower resolution,
// OpenDeX's own window made small, or a place remembered from a bigger screen.

import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { saveAppGeometry, TASKBAR_H, TITLEBAR_H_PX, useWindowStore } from '../src/window/windowStore.js';

const APP = { package: 'com.app.a', display_name: 'Uygulama A' };
const ORIGINAL = { w: window.innerWidth, h: window.innerHeight };

function desktop(w, h) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
}

async function shrinkTo(w, h) {
  desktop(w, h);
  await act(async () => {
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(1000);
  });
}

/** Enough of the title bar on the desktop to put the pointer on. */
function graspable(win, w, h) {
  const across = Math.min(win.x + win.w, w) - Math.max(win.x, 0);
  return across >= 100 && win.y >= 0 && win.y + TITLEBAR_H_PX <= h - TASKBAR_H;
}

async function mountApp() {
  // The hook on its own: the whole App would start every panel. On a tree without it nothing listens, as in the app.
  const hooks = import.meta.glob('../src/window/useDesktopFit.js');
  const load = Object.values(hooks)[0];
  const useDesktopFit = load ? (await load()).useDesktopFit : () => {};
  const Host = () => {
    useDesktopFit(true);
    return null;
  };
  return render(<Host />);
}

function place(...windows) {
  useWindowStore.setState({
    windows: windows.map((w, i) => ({ id: `w${i}`, package: `com.app.${i}`, zIndex: 10 + i, minimized: false, ...w })),
    nextZ: 20,
  });
}
const at = (i) => useWindowStore.getState().windows[i];

beforeEach(() => {
  localStorage.clear();
  api.get.mockResolvedValue({ data: { default_window_state: 'windowed' } });
  api.post.mockResolvedValue({ data: { window_id: 'w1', ws_url: '/ws/video/w1', display_w: 1280, display_h: 720 }, window_id: 'w1', ws_url: '/ws/video/w1', display_w: 1280, display_h: 720 });
  useWindowStore.setState({ windows: [], nextZ: 10 });
});

afterEach(() => {
  vi.useRealTimers();
  desktop(ORIGINAL.w, ORIGINAL.h);
  useWindowStore.setState({ windows: [] });
});

describe('the desktop got smaller while windows were open', () => {
  beforeEach(() => vi.useFakeTimers());

  it('pulls a window back whose title bar went out of reach', async () => {
    desktop(2560, 1440);
    await mountApp();
    place({ x: 1900, y: 200, w: 480, h: 780 }, { x: 300, y: 1300, w: 480, h: 780 });
    await shrinkTo(1366, 768);
    expect(graspable(at(0), 1366, 768)).toBe(true);
    expect(graspable(at(1), 1366, 768)).toBe(true);
    expect(at(0)).toMatchObject({ y: 200, w: 480, h: 780 });   // moved no more than needed
    expect(at(1)).toMatchObject({ x: 300, w: 480, h: 780 });
  });

  it('gives a snapped window its zone on the new desktop', async () => {
    desktop(2560, 1440);
    await mountApp();
    place({ x: 1280, y: 0, w: 1280, h: 1440 - TASKBAR_H, snapZone: 'right' });
    await shrinkTo(1366, 768);
    expect(at(0)).toMatchObject({ x: 683, y: 0, w: 683, h: 768 - TASKBAR_H, snapZone: 'right' });
  });

  it('brings the box back too that a maximized window returns to', async () => {
    desktop(2560, 1440);
    await mountApp();
    place({ x: 0, y: 0, w: 2560, h: 1392, maximized: true, _prevX: 2000, _prevY: 1200, _prevW: 480, _prevH: 780 });
    await shrinkTo(1366, 768);
    const w = at(0);
    expect(graspable({ x: w._prevX, y: w._prevY, w: w._prevW }, 1366, 768)).toBe(true);
  });

  it('leaves alone what is still reachable, and everything while OpenDeX is minimized', async () => {
    desktop(2560, 1440);
    await mountApp();
    place({ x: -300, y: 40, w: 480, h: 780 }, { x: 900, y: 500, w: 480, h: 780 });
    const before = useWindowStore.getState().windows;
    await shrinkTo(1366, 768);
    await shrinkTo(0, 0);
    expect(useWindowStore.getState().windows).toEqual(before);
  });
});

describe('a place remembered from a bigger screen', () => {
  it('opens an app where it can be seen', async () => {
    desktop(1366, 768);
    saveAppGeometry(APP.package, { x: 2100, y: 1100, w: 480, h: 780, maximized: false });
    await useWindowStore.getState().openWindow(APP);
    expect(graspable(at(0), 1366, 768)).toBe(true);
  });

  it('opens Files where it can be seen', () => {
    desktop(1366, 768);
    saveAppGeometry('com.opendex.files', { x: 2100, y: 1100, w: 900, h: 600 });
    useWindowStore.getState().openFilesWindow();
    expect(graspable(at(0), 1366, 768)).toBe(true);
  });
});
