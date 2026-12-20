// The phone's apps in Windows search: written while the setting is on, taken away when it is off, never wiped by a failed read.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const get = vi.fn();
const sync = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({ ...(await importOriginal()), api: { get: (...a) => get(...a) } }));
vi.mock('../src/links/appLinks.js', () => ({ syncAppSearch: (...a) => sync(...a) }));

import { useAppSearchSync } from '../src/links/useAppSearchSync.js';

const APPS = [{ package: 'com.google.android.youtube', display_name: 'YouTube' }];
const run = async (enabled, connected) => {
  const hook = renderHook(() => useAppSearchSync(enabled, connected));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return hook;
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(APPS);
  sync.mockReset().mockResolvedValue(1);
});

describe('useAppSearchSync', () => {
  it('touches nothing before the settings are read', async () => {
    await run(undefined, true);
    expect(sync).not.toHaveBeenCalled();
  });

  it('on: the phone app list goes to the Start menu', async () => {
    await run(true, true);
    expect(sync).toHaveBeenCalledWith(APPS);
  });

  it('on without a phone: the entries stay as they are', async () => {
    await run(true, false);
    expect(sync).not.toHaveBeenCalled();
  });

  it('off: every entry is taken away, with or without a phone', async () => {
    await run(false, false);
    expect(sync).toHaveBeenCalledWith([]);
  });

  it.each([['an empty list', () => get.mockResolvedValue([])], ['a failed read', () => get.mockRejectedValue(new Error('409'))]])('%s removes nothing', async (_name, arrange) => {
    arrange();
    await run(true, true);
    expect(sync).not.toHaveBeenCalled();
  });
});

describe('useAppSearchSync — event driven', () => {
  it('reads the list again when the phone says its apps changed, and not on a timer', async () => {
    vi.useFakeTimers();
    try {
      const { handleEvent } = await import('../src/events/eventStream.js');
      renderHook(() => useAppSearchSync(true, true));
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(get).toHaveBeenCalledTimes(1);

      await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
      expect(get).toHaveBeenCalledTimes(1);                           // ten minutes of nothing: no question

      await act(async () => { handleEvent({ type: 'device_packages_changed', payload: { packages: ['a'] } }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
      expect(get).toHaveBeenCalledTimes(2);

      // An app installed while the phone was away: no event came, but the helper greeting us again is the cue.
      await act(async () => { handleEvent({ type: 'device_daemon_connected', payload: { capabilities: [] } }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
      expect(get).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
