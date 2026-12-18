// Which windows count as unseen for the paint gate (window/windowSeen.js): only sure cases — minimized, or wholly behind a window
// that fills the screen. A wrong "unseen" would leave a visible window at one frame a second.
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { isWindowCovered, useWindowSeen, watchWindow } from '../src/window/windowSeen.js';
import { useWindowStore } from '../src/window/windowStore.js';

const VIEW = { w: 1920, h: 1080 };
const notInPip = { inPip: () => false };
const win = (id, extra = {}) => ({ id, x: 100, y: 100, w: 600, h: 500, zIndex: 1, ...extra });

describe('isWindowCovered', () => {
  it('a window behind a maximized one is covered', () => {
    const list = [win('a', { zIndex: 1 }), win('b', { zIndex: 2, maximized: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(true);
    expect(isWindowCovered(list, 'b', VIEW, notInPip)).toBe(false);
  });

  it('a window in front of the maximized one is not', () => {
    const list = [win('a', { zIndex: 3 }), win('b', { zIndex: 2, maximized: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(false);
  });

  it('ordinary overlapping windows never count (one may be mid-drag)', () => {
    const list = [win('a', { zIndex: 1 }), win('b', { zIndex: 2, x: 0, y: 0, w: 1920, h: 1000 })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(false);
  });

  it('a window reaching under the taskbar is not covered by a maximized one (the bar is see-through)', () => {
    const list = [win('a', { zIndex: 1, y: 700, h: 360 }), win('b', { zIndex: 2, maximized: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(false);
  });

  it('a fullscreen window covers everything below it, the taskbar strip too', () => {
    const list = [win('a', { zIndex: 1, y: 700, h: 360 }), win('b', { zIndex: 2, fullscreen: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(true);
  });

  it('only the on-screen part counts: a window pushed past the right edge is covered by what is on screen', () => {
    const list = [win('a', { zIndex: 1, x: 1700, w: 800 }), win('b', { zIndex: 2, maximized: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(true);
  });

  it('a minimized or popped-out screen-filling window covers nothing', () => {
    const minimized = [win('a'), win('b', { zIndex: 2, maximized: true, minimized: true })];
    expect(isWindowCovered(minimized, 'a', VIEW, notInPip)).toBe(false);
    const popped = [win('a'), win('b', { zIndex: 2, maximized: true })];
    expect(isWindowCovered(popped, 'a', VIEW, { inPip: (id) => id === 'b' })).toBe(false);
  });

  it('a pinned window stays above an unpinned maximized one', () => {
    const list = [win('a', { zIndex: 1, pinned: true }), win('b', { zIndex: 5, maximized: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(false);
  });

  it('two fullscreen windows share one layer: neither is called covered', () => {
    const list = [win('a', { fullscreen: true }), win('b', { zIndex: 2, fullscreen: true })];
    expect(isWindowCovered(list, 'a', VIEW, notInPip)).toBe(false);
  });

  it('unknown window or no viewport: not covered', () => {
    expect(isWindowCovered([win('b', { maximized: true, zIndex: 2 })], 'x', VIEW, notInPip)).toBe(false);
    expect(isWindowCovered([win('a'), win('b', { maximized: true, zIndex: 2 })], 'a', { w: 0, h: 0 }, notInPip)).toBe(false);
  });
});

describe('useWindowSeen', () => {
  const behind = { id: 'a', x: 10, y: 10, w: 300, h: 300, zIndex: 1 };
  const front = { id: 'b', x: 0, y: 0, w: 400, h: 400, zIndex: 2, maximized: true };

  it('a window behind a maximized one is unseen until its taskbar preview watches it', () => {
    useWindowStore.setState({ windows: [behind, front] });
    const { result } = renderHook(() => useWindowSeen(behind));
    expect(result.current).toBe(false);
    let release;
    act(() => { release = watchWindow('a'); });
    expect(result.current).toBe(true);
    act(() => { release(); release(); });                      // a double release is harmless
    expect(result.current).toBe(false);
  });

  it('seen again as soon as the maximized window is restored', () => {
    useWindowStore.setState({ windows: [behind, front] });
    const { result } = renderHook(() => useWindowSeen(behind));
    act(() => useWindowStore.setState({ windows: [behind, { ...front, maximized: false }] }));
    expect(result.current).toBe(true);
  });

  it('a minimized window is unseen', () => {
    useWindowStore.setState({ windows: [{ ...behind, minimized: true }] });
    const { result } = renderHook(() => useWindowSeen({ ...behind, minimized: true }));
    expect(result.current).toBe(false);
  });
});
