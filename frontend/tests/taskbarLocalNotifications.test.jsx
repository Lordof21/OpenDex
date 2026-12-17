// Görev çubuğunun bildirim listesine sayfa kendi bildirimini de ekler (odak sayacı bitince); liste onu göstermeli.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));

import { useNotificationStore } from '../src/state/notificationStore.js';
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
