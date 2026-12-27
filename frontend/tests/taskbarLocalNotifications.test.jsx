// Görev çubuğunun bildirim listesine sayfa kendi bildirimini de ekler (odak sayacı bitince); liste onu göstermeli.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));

import { useNotificationStore } from '../src/state/notificationStore.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { notificationCounts } from '../src/taskbar/taskbarModel.js';
import { useFocusTimer } from '../src/taskbar/Taskbar/useFocusTimer.js';
import { useTaskbarNotifications } from '../src/taskbar/Taskbar/useTaskbarNotifications.js';

afterEach(cleanup);

describe('useTaskbarNotifications', () => {
  it('telefonda hiç bildirim yokken odak sayacının bildirimi görünür', async () => {
    useNotificationStore.setState({ notifications: [] });
    const { result } = renderHook(() => useTaskbarNotifications());
    await act(async () => {});
    act(() => { result.current.setNotifications((current) => [{ id: 'focus-1', appId: 'focus' }, ...current]); });
    expect(result.current.notifications.map((n) => n.id)).toContain('focus-1');
  });
});


describe('the focus timer', () => {
  it('its notice stays when the phone reports something, and it is told while the list is closed', async () => {
    vi.useFakeTimers();
    useNotificationStore.setState({ notifications: [], soundEnabled: false });
    useSystemStore.setState({ toasts: [] });
    const { result } = renderHook(() => {
      const list = useTaskbarNotifications();
      return { ...list, timer: useFocusTimer(list.setNotifications) };
    });
    act(() => { result.current.timer.setFocusMinutes(1); });
    act(() => { result.current.timer.toggleFocus(); });
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(useSystemStore.getState().toasts).toHaveLength(1);
    act(() => { useNotificationStore.setState({ notifications: [{ id: 'n1', package: 'com.a', title: 'A', timestamp: 1 }] }); });
    expect(result.current.notifications.map((n) => n.appId)).toEqual(['focus', 'com.a']);
    vi.useRealTimers();
  });
});

describe('the badge of an app', () => {
  it('counts what has not been read, as the one on the Windows taskbar', () => {
    const list = [{ package: 'a' }, { package: 'a', read: true }, { package: 'a', is_ongoing: true }];
    expect(notificationCounts(list).get('a')).toBe(1);
  });
});
