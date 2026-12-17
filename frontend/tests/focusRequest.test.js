// Clicking the window that already has the focus is not news for the backend. It is still told once in a while: the focus request is
// also what reopens an app that was left from inside its window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { useWindowStore } from '../src/window/windowStore.js';

const base = { x: 0, y: 0, w: 480, h: 780, zIndex: 1, minimized: false, maximized: false, focused: false };
const focusPosts = () => api.post.mock.calls.filter(([path]) => path === '/api/windows/focus').map(([, body]) => body.window_id);
const click = (id) => useWindowStore.getState().focusWindow(id);
let serial = 0;
let a;
let b;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  api.post.mockResolvedValue({});
  serial += 1;                                  // fresh ids: the store remembers the last request across tests
  a = `a${serial}`;
  b = `b${serial}`;
  useWindowStore.setState({
    nextZ: 1,
    windows: [{ ...base, id: a, package: 'com.a' }, { ...base, id: b, package: 'com.b' }],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('focus requests', () => {
  it('the first click on a window tells the backend', () => {
    click(a);
    expect(focusPosts()).toEqual([a]);
  });

  it('further clicks on the focused window do not, for a while', () => {
    click(a);
    for (let i = 0; i < 4; i += 1) {
      vi.advanceTimersByTime(1100);
      click(a);
    }
    expect(focusPosts()).toEqual([a]);
  });

  it('after a few seconds it is told again (an app left from inside the window is reopened)', () => {
    click(a);
    vi.advanceTimersByTime(5100);
    click(a);
    expect(focusPosts()).toEqual([a, a]);
  });

  it('switching windows is told at once, both ways', () => {
    click(a);
    vi.advanceTimersByTime(400);
    click(b);
    vi.advanceTimersByTime(400);
    click(a);
    expect(focusPosts()).toEqual([a, b, a]);
  });

  it('a window that was unfocused meanwhile by something else is told at once', () => {
    click(a);
    useWindowStore.setState((s) => ({ windows: s.windows.map((w) => ({ ...w, focused: false })) }));
    vi.advanceTimersByTime(400);
    click(a);
    expect(focusPosts()).toEqual([a, a]);
  });

  it('a frozen or minimised window is told at once: the focus is what wakes it', () => {
    click(a);
    useWindowStore.setState((s) => ({ windows: s.windows.map((w) => (w.id === a ? { ...w, frozen: true } : w)) }));
    vi.advanceTimersByTime(400);
    click(a);
    expect(focusPosts()).toEqual([a, a]);
  });
});
