// The desktop's first load: refused while the phone is still binding, it must not stay empty.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const listeners = new Set();
vi.mock('../src/events/eventStream.js', () => ({
  subscribeToBackendEvents: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
}));

import { RETRY_MS, useDeviceData } from '../src/desktop/useDeviceData.js';
import { useSystemStore } from '../src/state/systemStore.js';

const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
const emit = (type) => act(async () => { listeners.forEach((listener) => listener({ type })); });

beforeEach(() => {
  vi.useFakeTimers();
  listeners.clear();
  useSystemStore.setState({ connectionState: 'checking' });
});
afterEach(() => vi.useRealTimers());

describe('useDeviceData', () => {
  it('loads once the phone is ready although every earlier try was refused', async () => {
    let ready = false;
    const load = vi.fn(async () => ready);
    renderHook(() => useDeviceData(load));
    await advance(0);
    await advance(RETRY_MS[0]);                                      // no phone: one more try, then it waits
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(2);

    await act(async () => { useSystemStore.setState({ connectionState: 'connected' }); });   // "binding": still refused
    await advance(0);
    expect(load).toHaveBeenCalledTimes(3);

    ready = true;
    await emit('device_connected');
    expect(load).toHaveBeenLastCalledWith({ force: true });
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(4);                           // it has what it needs: no more asking
  });

  it('keeps asking, further apart, while connected and refused', async () => {
    useSystemStore.setState({ connectionState: 'connected' });
    const load = vi.fn(async () => false);
    renderHook(() => useDeviceData(load));
    await advance(0);
    for (const pause of RETRY_MS) await advance(pause);
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(1 + RETRY_MS.length);
  });

  it('stops when the page part goes away', async () => {
    const load = vi.fn(async () => false);
    const { unmount } = renderHook(() => useDeviceData(load));
    await advance(0);
    unmount();
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });
});
