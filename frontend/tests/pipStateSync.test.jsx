// A popped-out window is its own webview with its own store. What one side changes (pin, picture fit, header, density, locks)
// must reach the other: the tray panel's "keep on top" used to change the main window only, and the popped-out window's Hub
// kept showing the old state. No change may bounce back to where it came from.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listeners = new Map();
const emit = vi.fn(async () => {});
vi.mock('@tauri-apps/api/event', () => ({
  emit: (...args) => emit(...args),
  listen: vi.fn(async (name, handler) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  }),
}));
vi.mock('../src/lib/isTauri.js', () => ({ inTauri: () => true }));
vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { PIP_COMMAND_EVENT, PIP_STATE_EVENT } from '../src/window/pip/pipBridge.js';
import { usePipHost } from '../src/window/pip/usePipHost.js';
import { usePipStateSync } from '../src/window/pip/usePipStateSync.js';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN = { id: 'w1', package: 'com.game', title: 'Game', pinned: false, videoFitMode: 'auto', headerMode: 'follow' };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const sent = (name) => emit.mock.calls.filter(([event]) => event === name).map(([, payload]) => payload);
const current = () => useWindowStore.getState().windows[0];
const deliver = (name, payload) => act(async () => { listeners.get(name)?.({ payload }); });

beforeEach(() => {
  listeners.clear();
  emit.mockClear();
  useWindowStore.setState({ windows: [{ ...WIN }], nextZ: 10 });
});
afterEach(cleanup);

const host = (pipWindow = {}) => renderHook(() => {
  const win = useWindowStore((s) => s.windows[0]);
  usePipHost({ win, pipWindow });
});
const popped = (onRemote = vi.fn()) => renderHook(() => {
  const win = useWindowStore((s) => s.windows[0]);
  usePipStateSync({ winId: 'w1', win, onRemote });
});

describe('main window → popped-out window', () => {
  it('pinning in the main window (the tray panel’s button) reaches the popped-out window once', async () => {
    host();
    await settle();
    expect(sent(PIP_STATE_EVENT)).toEqual([]);   // it opened with this state
    await act(async () => { useWindowStore.getState().togglePinWindow('w1'); });
    await settle();
    expect(sent(PIP_STATE_EVENT)).toEqual([{ winId: 'w1', state: expect.objectContaining({ pinned: true }) }]);
  });

  it('what the popped-out window reported is not sent back to it', async () => {
    host();
    await settle();
    await deliver(PIP_COMMAND_EVENT, { winId: 'w1', name: 'state', state: { pinned: true, videoFitMode: 'cover' } });
    await settle();
    expect(current()).toMatchObject({ pinned: true, videoFitMode: 'cover' });
    expect(sent(PIP_STATE_EVENT)).toEqual([]);
  });

  it('a popped-out window that has just loaded is told the state as it is now', async () => {
    useWindowStore.setState({ windows: [{ ...WIN, pinned: true }] });
    host();
    await settle();
    await deliver(PIP_COMMAND_EVENT, { winId: 'w1', name: 'hello' });
    expect(sent(PIP_STATE_EVENT)).toEqual([{ winId: 'w1', state: expect.objectContaining({ pinned: true }) }]);
  });

  it('a window that is not popped out sends nothing', async () => {
    host(null);
    await settle();
    await act(async () => { useWindowStore.getState().togglePinWindow('w1'); });
    await settle();
    expect(sent(PIP_STATE_EVENT)).toEqual([]);
  });
});

describe('popped-out window', () => {
  it('takes over the main window’s change, tells its owner what changed, and does not echo it', async () => {
    const onRemote = vi.fn();
    popped(onRemote);
    await settle();
    emit.mockClear();
    await deliver(PIP_STATE_EVENT, { winId: 'w1', state: { pinned: true, headerMode: 'hover' } });
    await settle();
    expect(current()).toMatchObject({ pinned: true, headerMode: 'hover', title: 'Game' });
    expect(onRemote).toHaveBeenCalledWith(expect.objectContaining({ pinned: false }), expect.objectContaining({ pinned: true }));
    expect(sent(PIP_COMMAND_EVENT)).toEqual([]);
  });

  it('its own change still goes to the main window; another window’s message is ignored', async () => {
    popped();
    await settle();
    emit.mockClear();
    await deliver(PIP_STATE_EVENT, { winId: 'other', state: { pinned: true } });
    expect(current().pinned).toBe(false);
    await act(async () => { useWindowStore.getState().togglePinWindow('w1'); });
    await settle();
    expect(sent(PIP_COMMAND_EVENT)).toEqual([{ winId: 'w1', name: 'state', state: expect.objectContaining({ pinned: true }) }]);
  });
});
