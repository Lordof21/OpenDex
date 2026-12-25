// Keeping Windows' notifications true to the phone's over time: bursts, races, a dropped cable, a locked PC, and what a click
// on each thing does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKEND_GRACE_MS, createToastController, LOST_GRACE_MS, PER_APP, PROGRESS_EVERY_MS, SETTLE_MS } from '../src/winToasts/toastController.js';

const message = (over = {}) => ({
  id: 'a1', package: 'com.whatsapp', category: 'msg', title: 'Ahmet', text: 'Selam',
  is_ongoing: false, kind: 'normal', actions: [], fresh: true, ...over,
});
const call = (over = {}) => message({ id: 'c1', category: 'call', title: 'Annem', text: 'Gelen arama', kind: 'call', is_ongoing: true, ...over });
const download = (value) => message({ id: 'd1', category: 'generic', title: 'film', text: '…', is_ongoing: true, progress: { value, max: 100 } });

let deps;
let c;
const received = (payload) => c.onBackendEvent({ type: 'notification_received', payload });
const updated = (payload) => c.onBackendEvent({ type: 'notification_updated', payload });
const cleared = (id) => c.onBackendEvent({ type: 'notification_cleared', payload: { id } });
const shows = () => deps.invoke.mock.calls.filter(([cmd]) => cmd === 'win_toast_show').map(([, args]) => args.spec);
const removes = () => deps.invoke.mock.calls.filter(([cmd]) => cmd === 'win_toast_remove').map(([, args]) => args.id);
const clears = () => deps.invoke.mock.calls.filter(([cmd]) => cmd === 'win_toast_clear').length;
const wait = (ms) => vi.advanceTimersByTimeAsync(ms);
const put = async (item) => {
  received(item);
  await wait(SETTLE_MS);
};

beforeEach(() => {
  vi.useFakeTimers();
  deps = {
    invoke: vi.fn(async (cmd) => (cmd === 'win_toast_show' ? true : null)),
    now: () => Date.now(),
    prepare: vi.fn(async () => {}),
    context: () => ({ appName: 'WhatsApp', hideContent: false, soundEnabled: true, quietIfFocused: [] }),
    listNotifications: vi.fn(async () => []),
    open: vi.fn(),
    openOnPc: vi.fn(),
    muteApp: vi.fn(),
    dismissOnPhone: vi.fn(),
    press: vi.fn(),
    reply: vi.fn(),
    isOwnEcho: () => false,
    answerCall: vi.fn(async () => ({})),
    callFailed: vi.fn(),
    onError: vi.fn(),
  };
  c = createToastController(deps);
});
afterEach(() => {
  c.dispose();
  vi.useRealTimers();
});

describe('arriving', () => {
  it('a message is on Windows within half a second', async () => {
    received(message());
    await wait(500);
    expect(shows()).toHaveLength(1);
  });

  it('a call does not wait at all', async () => {
    received(call());
    await wait(0);
    expect(shows()).toHaveLength(1);
  });

  it('six messages in a burst are one card with the last one', async () => {
    received(message({ text: '1' }));
    for (let i = 2; i <= 6; i += 1) updated(message({ text: String(i) }));
    await wait(SETTLE_MS);
    expect(shows().map((s) => s.body)).toEqual(['6']);
  });

  it('a chat that never stops talking is not held back forever', async () => {
    received(message({ text: '0' }));
    for (let i = 1; i <= 10; i += 1) {
      await wait(100);
      updated(message({ text: String(i) }));
    }
    expect(shows().length).toBeGreaterThanOrEqual(2);
  });

  it('cleared before it settled (a summary replaced by its messages): it never appears', async () => {
    received(message());
    await wait(100);
    cleared('a1');
    await wait(2000);
    expect(shows()).toEqual([]);
  });

  it('a new message marked read while it settles is still announced', async () => {
    received(message());
    updated(message({ fresh: undefined, read: true }));
    await wait(SETTLE_MS);
    expect(shows()).toHaveLength(1);
  });

  it('the shade at connect stays off Windows', async () => {
    for (const id of ['a1', 'a2', 'a3']) received(message({ id, fresh: false }));
    await wait(2000);
    expect(shows()).toEqual([]);
  });

  it('two chats are two cards', async () => {
    received(message());
    received(message({ id: 'a2', title: 'Ayşe' }));
    await wait(SETTLE_MS);
    expect(shows().map((s) => s.id)).toEqual(['a1', 'a2']);
  });

  it('the app’s icon is made before its first card', async () => {
    const order = [];
    deps.prepare.mockImplementation(async () => { order.push('icon'); });
    deps.invoke.mockImplementation(async (cmd) => { order.push(cmd); return true; });
    await put(message());
    expect(order).toEqual(['icon', 'win_toast_show']);
  });
});

describe('a download', () => {
  it('is redrawn at most once a second, ending on the newest value', async () => {
    await put(download(10));
    for (const v of [20, 30, 40, 50]) {
      await wait(100);
      updated(download(v));
    }
    expect(shows()).toHaveLength(1);
    await wait(PROGRESS_EVERY_MS);
    expect(shows().map((s) => s.progress.value)).toEqual([0.1, 0.5]);
  });

  it('finished and removed on the phone: its card goes', async () => {
    await put(download(99));
    cleared('d1');
    expect(removes()).toEqual(['d1']);
  });
});

describe('removed on the phone or in OpenDeX', () => {
  it('the Windows card goes', async () => {
    await put(message());
    cleared('a1');
    expect(removes()).toEqual(['a1']);
  });

  it('a notification that never had a card costs nothing', () => {
    cleared('unknown');
    expect(deps.invoke).not.toHaveBeenCalled();
  });

  it('removed while the card was on its way up: it is taken down again', async () => {
    let finish;
    deps.invoke.mockImplementation((cmd) => (cmd === 'win_toast_show' ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(null)));
    await put(message());
    cleared('a1');
    finish(true);
    await wait(0);
    expect(removes()).toEqual(['a1', 'a1']);
  });

  it('removed while its icon was being made: it is never shown', async () => {
    let finish;
    deps.prepare.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await put(message());
    cleared('a1');
    finish();
    await wait(0);
    expect(shows()).toEqual([]);
  });

  it('the caller hangs up: the ringing card goes', async () => {
    received(call());
    await wait(0);
    cleared('c1');
    expect(removes()).toEqual(['c1']);
  });

  it('answered on the phone: the ringing card goes', async () => {
    received(call());
    await wait(0);
    updated(call({ kind: 'normal' }));
    await wait(SETTLE_MS);
    expect(removes()).toEqual(['c1']);
  });
});

describe('what the user does to the Windows notification', () => {
  it('removes it: the phone’s goes too', async () => {
    await put(message());
    await c.onShellEvent({ id: 'a1', action: 'dismissed' });
    expect(deps.dismissOnPhone).toHaveBeenCalledWith('a1');
  });

  it('clicks it: the message opens, nothing is deleted', async () => {
    await put(message());
    await c.onShellEvent({ id: 'a1', action: 'open' });
    expect(deps.open).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1', package: 'com.whatsapp' }));
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('chooses "PC\'de aç" in the menu: the page opens on the PC, no DeX window, nothing deleted', async () => {
    await put(message({ web_url: 'https://www.reddit.com/r/hukuk/comments/1ypd3o1/x/' }));
    expect(shows()[0].contextActions).toEqual([{ id: 'open_pc', label: "PC'de aç (reddit.com)" }, { id: 'mute_app', label: 'WhatsApp burada çıkmasın' }]);
    await c.onShellEvent({ id: 'a1', action: 'open_pc' });
    expect(deps.openOnPc).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1', web_url: 'https://www.reddit.com/r/hukuk/comments/1ypd3o1/x/' }));
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('opens what the card says now, not what it said first', async () => {
    await put(message({ text: 'ilk' }));
    updated(message({ text: 'son' }));
    await wait(SETTLE_MS);
    await c.onShellEvent({ id: 'a1', action: 'open' });
    expect(deps.open).toHaveBeenCalledWith(expect.objectContaining({ text: 'son' }));
  });

  it('presses one of the app’s buttons: that button, by the phone’s number', async () => {
    await put(message({ actions: [{ action_id: 2, title: 'Sessize al' }] }));
    await c.onShellEvent({ id: 'a1', action: 'a-2' });
    expect(deps.press).toHaveBeenCalledWith('a1', 2);
  });

  it.each(['answer', 'decline'])('%s on a ringing call', async (action) => {
    received(call());
    await wait(0);
    await c.onShellEvent({ id: 'c1', action });
    expect(deps.answerCall).toHaveBeenCalledWith('c1', action);
    expect(deps.callFailed).not.toHaveBeenCalled();
  });

  it('answer, and the phone refuses: the user is told', async () => {
    deps.answerCall.mockRejectedValue(new Error('502'));
    received(call());
    await wait(0);
    await c.onShellEvent({ id: 'c1', action: 'answer' });
    expect(deps.callFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
  });

  it('"decline" can not reach a card that is not a call', async () => {
    await put(message());
    await c.onShellEvent({ id: 'a1', action: 'decline' });
    expect(deps.answerCall).not.toHaveBeenCalled();
  });

  it.each(['c1', 'd1'])('a removed call or download card (%s) deletes nothing on the phone', async (id) => {
    received(id === 'c1' ? call() : download(10));
    await wait(SETTLE_MS);
    await c.onShellEvent({ id, action: 'dismissed' });
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('an event for a card this page does not know does nothing', async () => {
    await c.onShellEvent({ id: 'stranger', action: 'dismissed' });
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('the same removal reported twice deletes once', async () => {
    await put(message());
    await c.onShellEvent({ id: 'a1', action: 'dismissed' });
    await c.onShellEvent({ id: 'a1', action: 'dismissed' });
    expect(deps.dismissOnPhone).toHaveBeenCalledTimes(1);
  });
});

describe('locked PC and the panic key', () => {
  it.each([['locked', { away: true }], ['panic', { panic: true }]])('%s: what was waiting to appear does not', async (_name, report) => {
    received(message());
    c.onPresence(report);
    await wait(2000);
    expect(shows()).toEqual([]);
  });

  it.each([['locked', { away: true }], ['panic', { panic: true }]])('%s: a removal seen afterwards deletes nothing on the phone', async (_name, report) => {
    await put(message());
    c.onPresence(report);
    await c.onShellEvent({ id: 'a1', action: 'dismissed' });
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('the shell says "not now": no record is kept', async () => {
    deps.invoke.mockResolvedValue(false);
    await put(message());
    await c.onShellEvent({ id: 'a1', action: 'dismissed' });
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });

  it('back at the desk, new messages appear again', async () => {
    c.onPresence({ away: true });
    c.onPresence({ away: false, panic: false });
    await put(message());
    expect(shows()).toHaveLength(1);
  });
});

describe('the phone goes away', () => {
  const lost = (reason) => c.onBackendEvent({ type: 'device_lost', payload: { reason } });

  it.each(['user_disconnect', 'switch_failed', 'device_switch'])('%s: everything goes at once', async (reason) => {
    await put(message());
    lost(reason);
    expect(clears()).toBe(1);
  });

  it('the cable is pulled and stays out: everything goes after the grace time', async () => {
    await put(message());
    lost('link_lost');
    await wait(LOST_GRACE_MS - 1);
    expect(clears()).toBe(0);
    await wait(1);
    expect(clears()).toBe(1);
  });

  it('a two-second blip (screen lock restarts adb) keeps them', async () => {
    await put(message());
    lost('link_lost');
    await wait(2000);
    c.onBackendEvent({ type: 'device_reconnected', payload: {} });
    await wait(LOST_GRACE_MS * 3);
    expect(clears()).toBe(0);
  });

  it('a link that flaps does not get its deadline pushed back forever', async () => {
    lost('link_lost');
    await wait(LOST_GRACE_MS - 1000);
    lost('link_lost');
    await wait(1000);
    expect(clears()).toBe(1);
  });

  it('after it, a click on an old card does nothing', async () => {
    await put(message());
    lost('device_switch');
    await c.onShellEvent({ id: 'a1', action: 'open' });
    expect(deps.open).not.toHaveBeenCalled();
  });
});

describe('the event stream was down', () => {
  const reopened = () => c.onBackendEvent({ type: '__stream_open', payload: {} });

  it('a notification that went meanwhile loses its card', async () => {
    await put(message());
    await put(message({ id: 'a2' }));
    deps.listNotifications.mockResolvedValue([message({ id: 'a2' })]);
    await reopened();
    expect(removes()).toEqual(['a1']);
  });

  it('a list that could not be read removes nothing', async () => {
    await put(message());
    deps.listNotifications.mockRejectedValue(new Error('offline'));
    await reopened();
    expect(removes()).toEqual([]);
  });

  it('a card that arrived while the list was on its way is not judged by it', async () => {
    await put(message());
    let answer;
    deps.listNotifications.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const done = reopened();
    await put(message({ id: 'late', title: 'Yeni' }));
    answer([message()]);
    await done;
    expect(removes()).toEqual([]);
  });

  it('nothing is up yet: the list is still read, for what is waiting on the phone', async () => {
    await reopened();
    expect(deps.listNotifications).toHaveBeenCalledTimes(1);
  });
});

describe('what is already on the phone', () => {
  const old = (id, over = {}) => message({ id, fresh: undefined, timestamp: 1000, ...over });
  const phoneHas = (...items) => deps.listNotifications.mockResolvedValue(items);

  it('goes into the notification center without a banner or a sound', async () => {
    phoneHas(old('a1'));
    await c.sync();
    expect(shows()).toEqual([expect.objectContaining({ id: 'a1', popup: false, silent: true, dismissible: true })]);
  });

  it('with the time it reached the phone', async () => {
    phoneHas(old('a1', { timestamp: 1797445453 }));
    await c.sync();
    expect(shows()[0].displayTimestamp).toBe(new Date(1797445453000).toISOString());
  });

  it('oldest first, so the newest ends up on top', async () => {
    phoneHas(old('new', { timestamp: 3000 }), old('old', { timestamp: 1000 }), old('mid', { timestamp: 2000 }));
    await c.sync();
    expect(shows().map((s) => s.id)).toEqual(['old', 'mid', 'new']);
  });

  it.each([
    ['music', { category: 'media' }],
    ['a system notice', { category: 'sys' }],
    ['a running service', { is_ongoing: true }],
    ['a call that is already ringing', { kind: 'call', category: 'call', is_ongoing: true }],
  ])('not %s', async (_name, over) => {
    phoneHas(old('x', over));
    await c.sync();
    expect(shows()).toEqual([]);
  });

  it('no more than Windows can hold for one app, and those are the newest', async () => {
    phoneHas(...Array.from({ length: 30 }, (_, i) => old(`n${i}`, { timestamp: i + 1 })));
    await c.sync();
    expect(shows()).toHaveLength(PER_APP);
    expect(shows().map((s) => s.id)).toContain('n29');
    expect(shows().map((s) => s.id)).not.toContain('n0');
  });

  it('the limit is per app', async () => {
    phoneHas(
      ...Array.from({ length: 20 }, (_, i) => old(`w${i}`, { timestamp: i + 1 })),
      old('t1', { package: 'org.telegram.messenger' }),
    );
    await c.sync();
    expect(shows().map((s) => s.id)).toContain('t1');
  });

  it('a card that is already up is not put up again', async () => {
    await put(message());
    phoneHas(message({ fresh: undefined }));
    await c.sync();
    expect(shows()).toHaveLength(1);
  });

  it('one the user clicked on Windows does not come back', async () => {
    phoneHas(old('a1'));
    await c.sync();
    await c.onShellEvent({ id: 'a1', action: 'open' });
    await c.sync();
    expect(shows()).toHaveLength(1);
  });

  it('…but comes back when it says something new', async () => {
    phoneHas(old('a1'));
    await c.sync();
    await c.onShellEvent({ id: 'a1', action: 'open' });
    phoneHas(old('a1', { text: 'başka' }));
    await c.sync();
    expect(shows()).toHaveLength(2);
  });

  it('one that was removed while the list was being read is not put up', async () => {
    let answer;
    deps.listNotifications.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const done = c.sync();
    cleared('a1');
    answer([old('a1')]);
    await done;
    expect(shows()).toEqual([]);
  });

  it('a list that arrives after the phone was disconnected puts nothing up', async () => {
    let answer;
    deps.listNotifications.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const done = c.sync();
    c.onBackendEvent({ type: 'device_lost', payload: { reason: 'user_disconnect' } });
    answer([old('a1')]);
    await done;
    expect(shows()).toEqual([]);
  });

  it('the backend’s connect events ask for the list once, not once per notification', async () => {
    phoneHas(old('a1'), old('a2'), old('a3'));
    for (const id of ['a1', 'a2', 'a3']) received(message({ id, fresh: false }));
    await wait(SETTLE_MS);
    expect(deps.listNotifications).toHaveBeenCalledTimes(1);
    expect(shows().every((s) => !s.popup && s.silent)).toBe(true);
    expect(shows()).toHaveLength(3);
  });

  it('nothing while the PC is locked; all of it, quietly, when it is unlocked', async () => {
    phoneHas(old('a1'));
    c.onPresence({ away: true });
    await c.sync();
    expect(shows()).toEqual([]);
    c.onPresence({ away: false, panic: false });
    await wait(SETTLE_MS);
    expect(shows()).toEqual([expect.objectContaining({ id: 'a1', popup: false })]);
  });

  it('nothing while the cable is out, even if the event stream reconnects', async () => {
    phoneHas(old('a1'));
    c.onBackendEvent({ type: 'device_lost', payload: { reason: 'link_lost' } });
    await wait(LOST_GRACE_MS);
    await c.onBackendEvent({ type: '__stream_open', payload: {} });
    expect(shows()).toEqual([]);
    c.onBackendEvent({ type: 'device_reconnected', payload: {} });
    await wait(SETTLE_MS);
    expect(shows()).toHaveLength(1);
  });
});

describe('OpenDeX’s backend goes away', () => {
  const closed = () => c.onBackendEvent({ type: '__stream_closed', payload: {} });
  const open = () => c.onBackendEvent({ type: '__stream_open', payload: {} });

  it('it was stopped: there is nobody to say "disconnected", and the cards still go', async () => {
    await put(message());
    closed();
    await wait(BACKEND_GRACE_MS - 1);
    expect(clears()).toBe(0);
    await wait(1);
    expect(clears()).toBe(1);
  });

  it('failed reconnects do not push the deadline back', async () => {
    closed();
    await wait(1000);
    closed();
    await wait(2000);
    closed();
    await wait(BACKEND_GRACE_MS - 3000);
    expect(clears()).toBe(1);
  });

  it('…and do not clear again and again while it stays away', async () => {
    closed();
    await wait(BACKEND_GRACE_MS);
    closed();
    await wait(BACKEND_GRACE_MS * 3);
    expect(clears()).toBe(1);
  });

  it('back within the grace time: nothing is touched', async () => {
    await put(message());
    deps.listNotifications.mockResolvedValue([message({ fresh: undefined })]);
    closed();
    await wait(1000);
    await open();
    await wait(BACKEND_GRACE_MS * 3);
    expect(clears()).toBe(0);
    expect(shows()).toHaveLength(1);
  });

  it('back later: what the phone still shows returns, quietly', async () => {
    await put(message());
    closed();
    await wait(BACKEND_GRACE_MS);
    deps.listNotifications.mockResolvedValue([message({ fresh: undefined })]);
    await open();
    expect(shows().at(-1)).toMatchObject({ id: 'a1', popup: false, silent: true });
  });

  it('while it is away, unlocking the PC puts nothing up', async () => {
    deps.listNotifications.mockResolvedValue([message({ fresh: undefined })]);
    closed();
    await wait(BACKEND_GRACE_MS);
    c.onPresence({ away: true });
    c.onPresence({ away: false });
    await wait(SETTLE_MS);
    expect(shows()).toEqual([]);
  });
});

describe('failures', () => {
  it('a card Windows refused is forgotten and the next message still comes', async () => {
    deps.invoke.mockRejectedValueOnce(new Error('winrt'));
    await put(message());
    expect(deps.onError).toHaveBeenCalledWith('show', expect.any(Error));
    updated(message({ text: 'ikinci' }));
    await wait(SETTLE_MS);
    expect(shows().map((s) => s.body)).toEqual(['Selam', 'ikinci']);
  });
});

describe('which apps may come up', () => {
  it('one that may not is never put up, and its card goes when the user decides so', async () => {
    await put(message());
    expect(shows()).toHaveLength(1);
    deps.context = (item) => ({ appName: 'WhatsApp', allowed: item.package !== 'com.whatsapp', hideContent: false, soundEnabled: true });
    deps.listNotifications.mockResolvedValue([message(), message({ id: 'b1', package: 'com.bank' })]);
    await c.retune();
    expect(removes()).toEqual(['a1']);
    expect(shows().map(({ id }) => id)).toEqual(['a1', 'b1']);
    await put(message({ id: 'a2' }));
    expect(shows()).toHaveLength(2);
  });

  it('the menu of a card silences its app, and the notification stays on the phone', async () => {
    await put(message());
    expect(shows()[0].contextActions).toEqual([{ id: 'mute_app', label: 'WhatsApp burada çıkmasın' }]);
    await c.onShellEvent({ id: 'a1', action: 'mute_app' });
    expect(deps.muteApp).toHaveBeenCalledWith('com.whatsapp');
    expect(deps.dismissOnPhone).not.toHaveBeenCalled();
  });
});
