// "PC'de aç" on a notification: a notification that carries a web page (`web_url`, chosen and verified on the phone) gets a one-tap
// button next to "read" and "dismiss" — in the heads-up toast and in the notification center. It opens the page in this computer's
// browser, marks the notification read, and never triggers the card's own "go to the target" tap.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(() => Promise.resolve([])), post: vi.fn(() => Promise.resolve({ ok: true })), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/lib/openExternal.js', async (importOriginal) => ({
  ...(await importOriginal()),
  openExternal: vi.fn(() => Promise.resolve(true)),
}));

import { api } from '../src/lib/api.js';
import { openExternal } from '../src/lib/openExternal.js';
import { ClockCalendar } from '../src/taskbar/ClockCalendar.jsx';
import ToastContainer from '../src/notifications/ToastContainer.jsx';
import { toCardModel } from '../src/notifications/notificationVisuals.js';
import { useNotificationStore } from '../src/state/notificationStore.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';

const REDDIT_URL = 'https://www.reddit.com/r/hukuk/comments/1ypd3o1/bunu_kullanmak_legal_mi/';
const REDDIT = {
  id: 'r1', android_key: '0|com.reddit.frontpage|0|abc|10414', package: 'com.reddit.frontpage', app_name: 'Reddit',
  title: 'hukuk:', text: 'bunu kullanmak legal mi?', category: 'generic', timestamp: Date.now() / 1000 - 30, read: false,
  actions: [], web_url: REDDIT_URL,
};
const PLAIN = {
  id: 'p1', android_key: '0|com.whatsapp|7|null|10080', package: 'com.whatsapp', app_name: 'WhatsApp',
  title: 'Ayşe', text: 'Toplantı 15:00', category: 'msg', timestamp: Date.now() / 1000 - 60, read: false, actions: [], web_url: null,
};

const pushToast = vi.fn();

beforeEach(() => {
  api.post.mockClear();
  openExternal.mockReset();
  openExternal.mockResolvedValue(true);
  pushToast.mockClear();
  useSystemStore.setState({ pushToast });
  api.get.mockImplementation(() => Promise.resolve(useNotificationStore.getState().notifications));
  useWindowStore.setState({ windows: [], focusWindow: vi.fn() });
  useNotificationStore.setState({ notifications: [REDDIT, PLAIN], activeToasts: [], privacyMode: false });
});

afterEach(() => {
  useNotificationStore.setState({ notifications: [], activeToasts: [] });
});

describe('the card model', () => {
  it('carries the page only when it is an https address', () => {
    expect(toCardModel(REDDIT)).toMatchObject({ webUrl: REDDIT_URL, webHost: 'reddit.com' });
    expect(toCardModel(PLAIN)).toMatchObject({ webUrl: null, webHost: '' });
    for (const bad of ['http://www.reddit.com/a', 'javascript:alert(1)', '', 5, null, undefined]) {
      expect(toCardModel({ ...REDDIT, web_url: bad }).webUrl).toBeNull();
    }
  });
});

describe('notification center', () => {
  it('offers the button only on a notification that has a page, and names the site', () => {
    render(<ClockCalendar now={new Date()} />);
    const buttons = screen.getAllByTestId('notification-open-pc');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAttribute('title', "PC'de aç (reddit.com)");
    expect(buttons[0]).toHaveAttribute('aria-label', "PC'de aç (reddit.com)");
  });

  it('opens the page in the computer’s browser, marks it read, and does not go to the notification’s target', async () => {
    const onRequestClose = vi.fn();
    render(<ClockCalendar now={new Date()} onRequestClose={onRequestClose} />);
    fireEvent.click(screen.getByTestId('notification-open-pc'));
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(REDDIT_URL));
    await waitFor(() => expect(useNotificationStore.getState().notifications.find((n) => n.id === 'r1').read).toBe(true));
    expect(api.post).not.toHaveBeenCalledWith('/api/notifications/open', expect.anything());
    expect(onRequestClose).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('reddit.com'), { tone: 'success' });
  });

  it('keeps the notification unread and says so when no browser could be asked', async () => {
    openExternal.mockResolvedValue(false);
    render(<ClockCalendar now={new Date()} />);
    fireEvent.click(screen.getByTestId('notification-open-pc'));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith(expect.any(String), { tone: 'error' }));
    expect(useNotificationStore.getState().notifications.find((n) => n.id === 'r1').read).toBe(false);
  });

  it('does not name the site while private mode hides what notifications say', () => {
    useNotificationStore.setState({ privacyMode: true });
    render(<ClockCalendar now={new Date()} />);
    const button = screen.getByTestId('notification-open-pc');
    expect(button).toHaveAttribute('title', "PC'de aç");
    expect(button.getAttribute('aria-label')).not.toMatch(/reddit/i);
  });
});

describe('heads-up toast', () => {
  it('opens the page, reads the notification and leaves the screen', async () => {
    useNotificationStore.setState({ activeToasts: [REDDIT] });
    render(<ToastContainer />);
    fireEvent.click(screen.getByTestId('notification-open-pc'));
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(REDDIT_URL));
    await waitFor(() => expect(useNotificationStore.getState().activeToasts).toEqual([]));
    expect(useNotificationStore.getState().notifications.find((n) => n.id === 'r1').read).toBe(true);
    expect(api.post).not.toHaveBeenCalledWith('/api/notifications/open', expect.anything());
  });

  it('shows no button on a notification without a page', () => {
    useNotificationStore.setState({ activeToasts: [PLAIN] });
    render(<ToastContainer />);
    expect(screen.queryByTestId('notification-open-pc')).toBeNull();
  });

  it('a failed open leaves the toast where it is', async () => {
    openExternal.mockResolvedValue(false);
    useNotificationStore.setState({ activeToasts: [REDDIT] });
    render(<ToastContainer />);
    fireEvent.click(screen.getByTestId('notification-open-pc'));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith(expect.any(String), { tone: 'error' }));
    expect(useNotificationStore.getState().activeToasts).toHaveLength(1);
  });
});
