import type { LinkInfo, PcState, Source } from '../src/protocol';

type Listener = (json: string) => void;

const mockNative = {
  text: '',
  listeners: { link: [] as Listener[], message: [] as Listener[], volume: [] as Listener[], files: [] as Listener[] },
  sent: [] as [string, string][],
};
const mockStored = new Map<string, string>();

jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    getItemSync: (key: string) => mockStored.get(key) ?? null,
    setItemSync: (key: string, value: string) => mockStored.set(key, value),
  },
}));

jest.mock('../src/native/NativeOpenDex', () => {
  const event = (name: 'link' | 'message' | 'volume' | 'files') => (listener: Listener) => {
    mockNative.listeners[name].push(listener);
    return { remove: () => mockNative.listeners[name].splice(mockNative.listeners[name].indexOf(listener), 1) };
  };
  return {
    __esModule: true,
    default: {
      snapshot: () => mockNative.text,
      addTile: jest.fn(),
      send: (type: string, json: string) => mockNative.sent.push([type, json]),
      setMode: jest.fn(),
      onLink: event('link'),
      onMessage: event('message'),
      onVolume: event('volume'),
      onFiles: event('files'),
      outbox: jest.fn(),
    },
  };
});

import { send, snapshot, startBridge } from '../src/bridge';
import { hasNews, hydrateFiles, lookedAtFiles, useFiles, type Sent } from '../src/state/files';
import { applyLink, canControl, useLink } from '../src/state/link';
import { clock, signed } from '../src/lib/format';
import {
  adjusted, applySources, chosen, closeQuick, hold, listOf, livePosition, openQuick, pick, setQuick, shownKind, takeBack,
  useMedia, volumeSource,
} from '../src/state/media';
import { pickedWindow, pickWindow, usePcStore } from '../src/state/pc';
import { hydrateSettings, setSetting, START, useSettings } from '../src/state/settings';
import { hydrateTab, onPadUrl, setTab, shownTab, useTab } from '../src/state/tab';
import {
  askNoticesOnce, askTileOnce, currentTip, endTips, hasEnded, hydrateTips, noteGesture, noteOpened, saveCounts, summaryText, timesOf, useTips,
} from '../src/state/tips';

const STATE: PcState = {
  lock: 'open', front: 'normal', control: 'on', opendex: 'running', own_window: false,
  scroll_natural: true, app: 'ok', bundled: 1, can_sleep: true, wired: true,
};
const LINK: LinkInfo = {
  link: 'CONNECTED', reason: null, line: 'usb', rtt: 3,
  pc: { id: '0123456789abcdef', name: 'Desk', version: '0.9.5', endpoint: '' },
  pcs: [{ id: '0123456789abcdef', name: 'Desk', wired: true, valid: true }],
};
const SCREEN = {
  locked: false,
  pictures: {},
  screen: { xdpi: 400, ydpi: 402 }, app: { version: 1, sdk: 36, brand: 'x', model: 'y' }, motion: { count: 0, p50: 0, p95: 0 },
};

const start = (link: LinkInfo | null, state: PcState | null) => {
  mockNative.text = JSON.stringify({ link, state, ...SCREEN });
  return startBridge();
};
const hear = (message: object) => mockNative.listeners.message.forEach((listener) => listener(JSON.stringify(message)));

beforeEach(() => {
  mockNative.sent.length = 0;
  useLink.setState({ ...LINK, link: 'IDLE', pc: null, pcs: [], state: null });
});

test('the snapshot fills the stores, events keep them current, stopping stops', () => {
  const stop = start(LINK, STATE);
  expect(useLink.getState()).toMatchObject({ ...LINK, state: STATE });
  hear({ t: 'state', ...STATE, lock: 'locked' });
  expect(useLink.getState().state?.lock).toBe('locked');
  stop();
  expect(mockNative.listeners).toEqual({ link: [], message: [], volume: [], files: [] });
});

test('before the native side has read its pairings there is nothing to show, and that is no error', () => {
  start(null, null)();
  expect(useLink.getState().state).toBeNull();
});

test('ready brings the first state', () => {
  const stop = start(LINK, null);
  hear({ t: 'ready', state: STATE, pc_name: 'Desk', pc_version: '0.9.5', endpoint: '' });
  expect(useLink.getState().state).toEqual(STATE);
  stop();
});

test('a broken or unknown message changes nothing', () => {
  const stop = start(LINK, STATE);
  hear({ t: 'state', lock: 'ajar' });
  hear({ t: 'from the future' });
  mockNative.listeners.message.forEach((listener) => listener('{'));
  mockNative.listeners.link.forEach((listener) => listener('{}'));
  expect(useLink.getState()).toMatchObject({ ...LINK, state: STATE });
  stop();
});

test('control needs the line, the permission and an open PC', () => {
  const at = (link: Partial<LinkInfo>, state: Partial<PcState> | null) =>
    canControl({ ...LINK, ...link, state: state && { ...STATE, ...state } });
  expect(at({}, {})).toBe(true);
  expect(at({ link: 'GRACE' }, {})).toBe(false);
  expect(at({}, null)).toBe(false);
  expect(at({}, { control: 'off' })).toBe(false);
  expect(at({}, { lock: 'locked' })).toBe(false);
  expect(at({}, { lock: 'secure' })).toBe(false);
});

test('what one PC said is not shown for another', () => {
  start(LINK, STATE)();
  applyLink({ ...LINK, link: 'GRACE' });
  expect(useLink.getState().state).toEqual(STATE);
  applyLink({ ...LINK, pc: { id: 'fedcba9876543210', name: 'Other', version: '', endpoint: '' } });
  expect(useLink.getState().state).toBeNull();
});

test('the countdown ends with its last second, with a cancel and with the line', () => {
  const stop = start(LINK, STATE);
  const left = () => useLink.getState().countdown?.left;
  hear({ t: 'power.count', act: 'lock', left: 5 });
  expect(useLink.getState().countdown).toEqual({ act: 'lock', left: 5 });
  hear({ t: 'power.count', act: 'lock', left: 0 });
  expect(left()).toBeUndefined();
  hear({ t: 'power.count', act: 'sleep', left: 3 });
  hear({ t: 'power.count', act: 'sleep', left: -1 });
  expect(left()).toBeUndefined();
  hear({ t: 'power.count', act: 'sleep', left: 2 });
  applyLink({ ...LINK, link: 'GRACE' });
  expect(left()).toBeUndefined();
  stop();
});

test('over the lock screen there is only the pad', () => {
  const stop = start(LINK, STATE);
  useTab.setState({ tab: 'devret' });
  hear({ t: 'phone', locked: true });
  expect(shownTab(useTab.getState())).toBe('pad');
  hear({ t: 'phone', locked: false });
  expect(shownTab(useTab.getState())).toBe('devret');
  stop();
});

test('the tile leads to the pad, another link does not', () => {
  useTab.setState({ tab: 'devret' });
  onPadUrl('opendex://pair?d=abc');
  onPadUrl(null);
  expect(useTab.getState().tab).toBe('devret');
  onPadUrl('opendex://pad');
  expect(useTab.getState().tab).toBe('pad');
});

test('the tile is offered once, from the second opening on', () => {
  mockStored.clear();
  hydrateTips();
  const ask = jest.fn();
  noteOpened();
  askTileOnce(ask);
  expect(ask).not.toHaveBeenCalled();
  noteOpened();
  askTileOnce(ask);
  askTileOnce(ask);
  expect(ask).toHaveBeenCalledTimes(1);
  hydrateTips();
  askTileOnce(ask);
  expect(ask).toHaveBeenCalledTimes(1);
});

test('the question about notices comes once', () => {
  hydrateTips();
  const ask = jest.fn();
  askNoticesOnce(ask);
  askNoticesOnce(ask);
  hydrateTips();
  askNoticesOnce(ask);
  expect(ask).toHaveBeenCalledTimes(1);
});

test('the dot says that a file has ended since the user last looked', () => {
  const stop = start(LINK, STATE);
  const file = (id: string, state: Sent['state'], time: number): Sent => (
    { id, name: 'a', size: 1, kind: 'file', state, code: '', time, sent: 0 });
  const tell = (...files: Sent[]) => mockNative.listeners.files.forEach((listener) => listener(JSON.stringify(files)));
  const dot = () => hasNews(useFiles.getState());
  mockStored.clear();
  hydrateFiles();
  tell(file('1', 'SENDING', 10), file('2', 'QUEUED', 20));
  expect(useFiles.getState().items.map(({ id }) => id)).toEqual(['2', '1']);
  expect(dot()).toBe(false);
  tell(file('1', 'DONE', 30));
  expect(dot()).toBe(true);
  lookedAtFiles();
  expect(dot()).toBe(false);
  hydrateFiles();
  expect(dot()).toBe(false);
  tell(file('1', 'ASK', Date.now() + 1));
  expect(dot()).toBe(true);
  stop();
});

test('a message goes out by name, its fields as JSON', () => {
  send({ t: 'key', key: 'pageup', mods: [] });
  expect(mockNative.sent).toEqual([['key', '{"key":"pageup","mods":[]}']]);
  mockNative.text = JSON.stringify({ link: null, state: null, ...SCREEN });
  expect(snapshot().screen.xdpi).toBe(400);
});

describe('settings', () => {
  const hydrated = (stored?: string) => {
    mockStored.clear();
    if (stored !== undefined) mockStored.set('settings.v1', stored);
    hydrateSettings();
    return useSettings.getState();
  };

  test.each([undefined, '', '{', 'null', '[]', '7'])('begin anew without a usable record: %p', (stored) => {
    expect(hydrated(stored)).toEqual(START);
  });

  test('a value outside its limits is brought back, one of another type is dropped', () => {
    expect(hydrated('{"pointerSpeed":99,"scrollSpeed":"fast","scrollNatural":1,"sideStrip":"top","color":"red"}'))
      .toEqual({ ...START, pointerSpeed: 2.5 });
  });

  test('what is set is there after a restart', () => {
    hydrated();
    setSetting('scrollNatural', false);
    setSetting('scrollSpeed', 0.5);
    const restarted = hydrated(mockStored.get('settings.v1'));
    expect(restarted).toEqual({ ...START, scrollSpeed: 0.5, scrollNatural: false });
  });

  test('there are twelve at most', () => {
    expect(Object.keys(START).length).toBeLessThanOrEqual(12);
  });
});

test('what a click went into is forgotten with the line', () => {
  const stop = start(LINK, STATE);
  hear({ t: 'caret', editable: true, password: false });
  expect(useLink.getState().caret).toEqual({ editable: true, password: false });
  applyLink({ ...LINK, link: 'GRACE' });
  expect(useLink.getState()).toMatchObject({ caret: null, state: STATE });
  stop();
});

describe('tips and counts', () => {
  beforeEach(() => {
    mockStored.clear();
    hydrateTips();
  });

  test('come one at a time, and one that is done out of turn does not come', () => {
    const now = () => currentTip(useTips.getState());
    expect(now()).toBe('move');
    noteGesture('scroll');
    expect(now()).toBe('move');
    noteGesture('move');
    expect(now()).toBe('keyboard');
    hydrateTips();
    expect(now()).toBe('keyboard');
    noteGesture('keyboard');
    expect(now()).toBe('adjust');
    endTips();
    expect(now()).toBeNull();
  });

  test('what was counted is there after a restart, and a gesture alone writes nothing', () => {
    endTips();
    const before = new Map(mockStored);
    noteGesture('tap');
    noteGesture('tap');
    expect(mockStored).toEqual(before);
    saveCounts();
    hydrateTips();
    expect(timesOf('tap')).toBe(2);
  });

  test('a broken record of counts is dropped entry by entry', () => {
    mockStored.set('counts.v1', '{"tap":"many","scroll":3}');
    hydrateTips();
    expect([timesOf('tap'), timesOf('scroll')]).toEqual([0, 3]);
  });

  test('the summary holds numbers and no names', () => {
    useLink.setState({ ...LINK, pc: { ...LINK.pc!, name: 'Desk of Ada' } });
    noteGesture('tap');
    expect(summaryText({ version: '1.0.0', model: 'POCO X7', sdk: 36 }))
      .toBe('OpenDeX 1.0.0\nPOCO X7, Android API 36\ntap: 1');
  });
});

test('skipping what the pad teaches leaves the other tips alone', () => {
  mockStored.clear();
  hydrateTips();
  noteGesture('tab_slide');
  endTips();
  expect(currentTip(useTips.getState())).toBeNull();
  expect(hasEnded('tab_slide')(useTips.getState())).toBe(true);
  mockStored.clear();
  hydrateTips();
  endTips();
  expect(hasEnded('tab_slide')(useTips.getState())).toBe(false);
});

test('the list of apps belongs to one PC, and its pictures come one by one', () => {
  const stop = start(LINK, STATE);
  const items = [{
    id: 'win-1', package: 'com.example.chat', name: 'Chat', where: 'pc', front: true, locked: false,
    icon: 'icon:com.example.chat',
  }];
  hear({ t: 'devret', phone: 'this', items });
  hear({ t: 'image', slot: 'icon:com.example.chat', path: '/cache/1.png' });
  expect(usePcStore.getState()).toEqual({
    windows: null, picked: null,
    devret: { phone: 'this', items }, pictures: { 'icon:com.example.chat': '/cache/1.png' },
  });
  const say = (link: LinkInfo) => mockNative.listeners.link.forEach((listener) => listener(JSON.stringify(link)));
  say({ ...LINK, link: 'RECONNECTING' });
  expect(usePcStore.getState().devret).not.toBeNull();
  say({ ...LINK, pc: { ...LINK.pc!, id: 'fedcba9876543210' } });
  expect(usePcStore.getState().devret).toBeNull();
  stop();
});

test('a window that is gone takes its picture with it, and what the user wanted to do with it', () => {
  const stop = start(LINK, STATE);
  const window = { title: 'Notes', app: 'Notepad', min: false, protected: false, resizable: true, context: 'other' };
  hear({ t: 'windows', items: [{ ...window, id: 'screen' }, { ...window, id: 'w1a' }] });
  hear({ t: 'image', slot: 'win:w1a', path: '/cache/1.jpg' });
  hear({ t: 'image', slot: 'win:screen', path: '/cache/2.jpg' });
  pickWindow('w1a');
  expect(pickedWindow(usePcStore.getState())?.title).toBe('Notes');
  hear({ t: 'windows', items: [{ ...window, id: 'screen' }] });
  expect(pickedWindow(usePcStore.getState())).toBeNull();
  expect(usePcStore.getState().picked).toBeNull();
  expect(usePcStore.getState().pictures['win:w1a']).toBeUndefined();
  expect(usePcStore.getState().pictures['win:screen']).toBe('/cache/2.jpg');
  stop();
});

test('the last screen comes back, unless it is gone', () => {
  setTab('devret');
  hydrateTab(['pad', 'pc', 'devret']);
  expect(useTab.getState().tab).toBe('devret');
  hydrateTab(['pad', 'pc']);
  expect(useTab.getState().tab).toBe('pad');
});

test('what makes a sound is kept, and a key counts before the PC has said so', () => {
  const stop = start(LINK, STATE);
  const item = {
    id: 'pc:main', side: 'pc', name: '', level: 40, copy: false, playing: false, video: null, order: 0,
  };
  hear({ t: 'sources', items: [item], volume: 'pc:main', video: null });
  expect(volumeSource(useMedia.getState())?.level).toBe(40);
  mockNative.listeners.volume.forEach((listener) => listener('{"src":"pc:main","level":42}'));
  expect(volumeSource(useMedia.getState())?.level).toBe(42);
  hear({ t: 'sources', items: [], volume: null, video: null });
  expect(volumeSource(useMedia.getState())).toBeNull();
  stop();
});

describe('quick adjust', () => {
  const video = (more: object = {}) =>
    ({ pos: 10_000, len: 60_000, at: 0, now: 0, seekable: true, arrows: false, live: false, ...more });
  const source = (id: string, more: Partial<Source> = {}): Source =>
    ({ id, side: 'pc', name: id, level: 50, copy: false, playing: false, video: null, order: 0, ...more });
  const say = (items: Source[], wound: string | null = null) => applySources({ items, volume: 'pc:main', video: wound });
  const ids = (kind: 'volume' | 'video') => listOf(kind)(useMedia.getState()).map(({ id }) => id);
  const state = () => useMedia.getState();

  beforeEach(() => {
    jest.useFakeTimers();
    mockStored.clear();
    closeQuick();
  });
  afterEach(() => jest.useRealTimers());

  test('volumes: the whole, who plays, the others; an app that is heard on the phone has none', () => {
    say([
      source('quiet'), source('loud', { playing: true }), source('phone:app:x', { level: null, playing: true }),
      source('phone:media', { level: null }), source('pc:main'),
    ]);
    expect(ids('volume')).toEqual(['pc:main', 'phone:media', 'loud', 'quiet']);
  });

  test('videos: who plays, then who rests, the last one first', () => {
    say([
      source('a', { video: video(), order: 1 }), source('b', { video: video(), order: 3 }), source('c'),
      source('d', { video: video(), order: 2, playing: true }), source('e', { video: video(), order: 4, playing: true }),
    ]);
    expect(ids('video')).toEqual(['e', 'd', 'b', 'a']);
  });

  test('while it is open whoever begins comes last and is not chosen', () => {
    say([source('pc:main'), source('a', { video: video(), playing: true, order: 1 })], 'a');
    openQuick();
    setQuick('video');
    say([source('pc:main'), source('b', { video: video(), playing: true, order: 2 }), source('a', { video: video(), order: 1 })], 'b');
    expect(ids('video')).toEqual(['a', 'b']);
    expect(chosen('video')(state())?.id).toBe('a');
    closeQuick();
    expect(chosen('video')(state())?.id).toBe('b');
  });

  test('a source that has gone gives way to what the PC means, and the last video to the volume', () => {
    say([source('pc:main'), source('a', { video: video() })], 'a');
    openQuick();
    setQuick('video');
    pick('volume', 'a');
    say([source('pc:main')]);
    expect(volumeSource(state())?.id).toBe('pc:main');
    expect(shownKind(state())).toBe('volume');
  });

  test('it opens with what was turned last time', () => {
    say([source('a', { video: video() })], 'a');
    setQuick('video');
    closeQuick();
    openQuick();
    expect(shownKind(state())).toBe('video');
  });

  test('under the fingers nothing changes, and the last word counts when they lift', () => {
    say([source('pc:main', { level: 40 })]);
    hold(true);
    say([source('pc:main', { level: 10 })]);
    say([source('pc:main', { level: 20 })]);
    expect(volumeSource(state())?.level).toBe(40);
    hold(false);
    expect(volumeSource(state())?.level).toBe(20);
    adjusted('volume', 'pc:main', 61.6);
    expect(volumeSource(state())?.level).toBe(62);
  });

  test('a place goes on by itself, without comparing two clocks', () => {
    say([source('a', { playing: true, video: video({ at: 5_000_000, now: 5_002_000 }) })], 'a');
    const item = () => chosen('video')(state())!;
    expect(livePosition(item())).toBe(12_000);
    jest.advanceTimersByTime(3_000);
    expect(livePosition(item())).toBeCloseTo(15_000, 0);
    jest.advanceTimersByTime(90_000);
    expect(livePosition(item())).toBe(60_000);
    say([source('a', { video: video({ at: 0, now: 9_000 }) })], 'a');
    expect(livePosition(item())).toBe(10_000);
  });

  test('a new place counts until the PC says otherwise', () => {
    say([source('a', { video: video() })], 'a');
    const now = () => livePosition(chosen('video')(state())!);
    adjusted('video', 'a', 30_000);
    expect(now()).toBe(30_000);
    takeBack();
    expect(now()).toBe(10_000);
    adjusted('video', 'a', 30_000);
    say([source('a', { video: video({ pos: 31_000 }) })], 'a');
    takeBack();
    expect(now()).toBe(31_000);
  });
});

test('times are short, and an amount says which way', () => {
  expect([0, 9_999, 2_530_000, 3_723_000, -5].map(clock)).toEqual(['0:00', '0:09', '42:10', '1:02:03', '0:00']);
  expect([84_000, -40_900, 999, -999].map(signed)).toEqual(['+1:24', '-0:40', '0:00', '0:00']);
});
