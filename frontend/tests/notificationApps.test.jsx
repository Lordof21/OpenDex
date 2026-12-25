// Which apps of the phone may come up on this computer: the rule, the count behind the order, and the page.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../src/desktop/appRegistry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAppList: async () => [{ package: 'com.whatsapp', display_name: 'WhatsApp' }, { package: 'com.bank', display_name: 'Banka' }],
}));

import NotificationApps, { rowsFor } from '../src/settings/NotificationApps.jsx';
import { useNotificationStore } from '../src/state/notificationStore.js';
import { noteArrival, resetTallyForTests, tally } from '../src/winToasts/appTally.js';
import { choiceFor, isAllowed, levelOf } from '../src/winToasts/toastRules.js';

const DAY = 86_400_000;
beforeEach(() => {
  localStorage.clear();
  resetTallyForTests();
  useNotificationStore.setState({ notifications: [] });
});
afterEach(cleanup);

describe('the rule', () => {
  const ad = { package: 'com.shop', category: 'generic', kind: 'normal' };
  it.each([
    ['a message', { category: 'msg' }, true], ['a call', { kind: 'call' }, true], ['an alarm', { kind: 'alarm' }, true],
    ['a code', { otp: '123456' }, true], ['a chat of an app nobody knows', { can_reply: true }, true],
    ['an offer', {}, false], ['a muted chat', { category: 'msg', silent: true }, false], ['a code without a sound', { otp: '1', silent: true }, true],
  ])('important: %s', (_name, over, expected) => {
    expect(isAllowed({}, { ...ad, ...over })).toBe(expected);
  });

  it("an app's own choice goes before the general one, in both directions", () => {
    const settings = { windows_notifications_level: 'off', windows_notifications_apps: { 'com.shop': 'all' } };
    expect(isAllowed(settings, ad)).toBe(true);
    expect(isAllowed(settings, { ...ad, package: 'com.whatsapp', kind: 'call' })).toBe(false);
    expect(isAllowed({ windows_notifications_level: 'all', windows_notifications_apps: { 'com.shop': 'off' } }, { ...ad, kind: 'call' })).toBe(false);
  });

  it('a choice is added and taken back without touching the others', () => {
    const settings = { windows_notifications_apps: { a: 'off' } };
    expect(choiceFor(settings, 'b', 'all')).toEqual({ windows_notifications_apps: { a: 'off', b: 'all' } });
    expect(choiceFor(settings, 'a', null)).toEqual({ windows_notifications_apps: {} });
    expect(settings.windows_notifications_apps).toEqual({ a: 'off' });
    expect(levelOf(null, 'a')).toBe('important');
  });
});

describe('the count', () => {
  it('is over seven days, and older ones are thrown away', () => {
    const now = 100 * DAY;
    noteArrival('a', now - 8 * DAY);
    noteArrival('a', now - 6 * DAY);
    noteArrival('a', now);
    noteArrival('b', now);
    expect(tally(now)).toEqual({ a: 2, b: 1 });
    expect(Object.keys(JSON.parse(localStorage.getItem('opendex.notifications.tally.v1')))).toHaveLength(2);
  });

  it('a broken store counts from the beginning', () => {
    localStorage.setItem('opendex.notifications.tally.v1', '{oops');
    noteArrival('a');
    expect(tally()).toEqual({ a: 1 });
  });
});

describe('the page', () => {
  const save = vi.fn();
  const show = async (live = {}) => {
    render(<NotificationApps live={live} actions={{ save }} />);
    await act(async () => {});
  };
  const names = () => screen.getAllByRole('listitem').map((row) => within(row).getAllByText(/./)[0].textContent);
  beforeEach(() => save.mockReset());

  it('the loudest app is first, and one touch silences it', async () => {
    noteArrival('com.whatsapp');
    for (let i = 0; i < 3; i += 1) noteArrival('com.bank');
    await show();
    const [loudest] = screen.getAllByRole('listitem');
    expect(within(loudest).getByText('Banka')).toBeTruthy();
    expect(within(loudest).getByText('7 günde 3 bildirim · Genel seçime uyuyor')).toBeTruthy();
    fireEvent.click(within(loudest).getByRole('radio', { name: 'Kapalı' }));
    expect(save).toHaveBeenCalledWith({ windows_notifications_apps: { 'com.bank': 'off' } });
  });

  it('an app with a choice of its own can follow the general one again', async () => {
    await show({ windows_notifications_apps: { 'com.bank': 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Banka genel seçime uysun' }));
    expect(save).toHaveBeenCalledWith({ windows_notifications_apps: {} });
  });

  it('nothing has arrived: it says so, and the search finds what is installed', async () => {
    await show();
    expect(screen.getByRole('status').textContent).toMatch(/Henüz bildirim gelmedi/);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'whats' } });
    expect(names()).toHaveLength(1);
    expect(screen.getByText('WhatsApp')).toBeTruthy();
  });

  it('the general choice', async () => {
    await show({ windows_notifications_level: 'all' });
    fireEvent.click(screen.getByRole('button', { name: /Yalnız önemliler/ }));
    expect(save).toHaveBeenCalledWith({ windows_notifications_level: 'important' });
  });

  it("OpenDeX's own windows are no apps of the phone", () => {
    expect(rowsFor({ counts: { 'com.opendex.files': 4, a: 1 }, chosen: {}, present: new Map(), installed: [], query: '' }).map(({ pkg }) => pkg)).toEqual(['a']);
  });
});
