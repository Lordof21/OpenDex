// The tray panel's app list: read when opened, read again when the phone is back after a drop (it may have asked while the phone was
// away and got nothing), when an app is installed or removed, and a failed read is retried instead of left empty.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const fetchAppList = vi.fn();
vi.mock('../src/desktop/appRegistry.js', () => ({ fetchAppList: (...a) => fetchAppList(...a) }));

import { handleEvent } from '../src/events/eventStream.js';
import { useApps } from '../src/flyout/useApps.js';

const APPS = [{ package: 'com.a', display_name: 'A' }];
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  fetchAppList.mockReset().mockResolvedValue(APPS);
});
afterEach(() => vi.useRealTimers());

describe('useApps (tray panel)', () => {
  it('reads when opened', async () => {
    const { result } = renderHook(() => useApps());
    await flush();
    expect(result.current).toEqual(APPS);
    expect(fetchAppList).toHaveBeenCalledTimes(1);
  });

  it.each(['device_reconnected', 'device_daemon_connected', 'device_packages_changed', 'device_connected'])('%s: reads the list again (once, after the burst)', async (type) => {
    renderHook(() => useApps());
    await flush();
    await act(async () => { handleEvent({ type, payload: {} }); handleEvent({ type, payload: {} }); });
    await flush(2000);
    expect(fetchAppList).toHaveBeenCalledTimes(2);
    expect(fetchAppList).toHaveBeenLastCalledWith({ force: true });
  });

  it('a read that fails because the phone is away is retried until it works', async () => {
    fetchAppList.mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('503')).mockResolvedValue(APPS);
    const { result } = renderHook(() => useApps());
    await flush();
    expect(result.current).toEqual([]);
    await flush(4100);
    expect(result.current).toEqual([]);
    await flush(4100);
    expect(result.current).toEqual(APPS);
  });

  it('stops asking after it is closed', async () => {
    fetchAppList.mockRejectedValue(new Error('503'));
    const { unmount } = renderHook(() => useApps());
    await flush();
    unmount();
    await flush(60_000);
    expect(fetchAppList).toHaveBeenCalledTimes(1);
  });
});
