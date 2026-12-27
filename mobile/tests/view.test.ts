import type { LinkInfo, PcWindow } from '../src/protocol';

type Listener = (json: string) => void;
type Answer = { resolve: (json: string) => void; reject: (error: Error) => void };

const mockNative = { sent: [] as unknown[], asked: [] as unknown[], answers: [] as Answer[], hear: (_json: string) => {} };

const mockStored = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    getItemSync: (key: string) => mockStored.get(key) ?? null,
    setItemSync: (key: string, value: string) => mockStored.set(key, value),
  },
}));
jest.mock('../src/native/NativeOpenDex', () => ({
  __esModule: true,
  default: {
    snapshot: () => JSON.stringify({ link: null, state: null, pictures: {}, locked: false }),
    send: (type: string, json: string) => mockNative.sent.push([type, JSON.parse(json)]),
    request: (type: string, json: string) => new Promise((resolve, reject) => {
      mockNative.asked.push([type, JSON.parse(json)]);
      mockNative.answers.push({ resolve, reject });
    }),
    onLink: () => ({ remove: jest.fn() }),
    onMessage: (listener: Listener) => {
      mockNative.hear = listener;
      return { remove: jest.fn() };
    },
    onVolume: () => ({ remove: jest.fn() }),
    onFiles: () => ({ remove: jest.fn() }),
    outbox: jest.fn(),
  },
}));

import { startBridge } from '../src/bridge';
import { inside, onGlass } from '../src/lib/fit';
import { useLink } from '../src/state/link';
import {
  closeLens, closeView, hydrateViews, loseView, openLens, openView, resizeView, setViewMode, showView, useLens, useView,
} from '../src/state/view';

const NOTES: PcWindow = {
  id: 'w1a', title: 'Notes', app: 'Notepad', min: false, protected: false, resizable: true, context: 'other',
};
const POSTER = { path: '/p.jpg', from: { x: 0, y: 0, width: 160, height: 100 } };
const now = () => useView.getState();
const opened = (view: number, input = now().mode.input) => mockNative.hear(JSON.stringify({
  t: 'view.opened', view, w: 1080, h: 2400, context: 'other', input, resizable: true, secure: false }));
const closed = (view: number, code: string) => mockNative.hear(JSON.stringify({ t: 'view.closed', view, code }));

/** As the PC does it: the word first, then the number as the answer to the question. */
const answer = async (view: number) => {
  opened(view);
  mockNative.answers.shift()!.resolve(JSON.stringify({ ok: true, data: { view } }));
  await Promise.resolve().then(() => undefined).then(() => undefined);
};
const refuse = async (code: string) => {
  mockNative.answers.shift()!.reject(Object.assign(new Error('no'), { code }));
  await Promise.resolve().then(() => undefined).then(() => undefined);
};
const look = async (view: number) => {
  showView(NOTES, POSTER);
  void openView(1080, 2400);
  await answer(view);
};

let stop: () => void;
beforeEach(() => {
  mockNative.sent = [];
  mockNative.asked = [];
  mockNative.answers = [];
  mockStored.clear();
  hydrateViews();
  stop = startBridge();
  useLink.setState({ link: 'CONNECTED' } as LinkInfo);
});
afterEach(() => {
  closeView();
  stop();
});

test('a picture is asked for in the size of the glass and lives once the PC has answered', async () => {
  await look(7);
  expect(mockNative.asked).toEqual([['view.open', {
    kind: 'window', id: 'w1a', w: 1080, h: 2400, density: expect.any(Number), mobile: false }]]);
  expect(now()).toMatchObject({ step: 'live', opened: { view: 7, input: 'mouse' }, hasFrame: false });
});

test('the whole screen keeps its own shape', () => {
  showView({ ...NOTES, id: 'screen', resizable: false }, null);
  void openView(1080, 2400);
  expect(mockNative.asked[0]).toEqual(['view.open', expect.objectContaining({ kind: 'screen', mobile: false })]);
  expect(mockNative.asked[0]).not.toEqual(['view.open', expect.objectContaining({ id: expect.anything() })]);
});

test('a second touch changes nothing, neither on the card nor while the PC is being asked', async () => {
  showView(NOTES, null);
  showView({ ...NOTES, id: 'w2b' }, null);
  expect(now().window?.id).toBe('w1a');
  void openView(1080, 2400);
  void openView(1080, 2400);
  expect(mockNative.asked).toHaveLength(1);
});

test('who leaves before the PC is ready does not leave the picture running', async () => {
  showView(NOTES, null);
  void openView(1080, 2400);
  closeView();
  expect(mockNative.sent).toEqual([]);       // the phone does not know the number yet
  await answer(7);
  expect(mockNative.sent).toEqual([['view.close', { view: 7 }]]);
  expect(now().window).toBeNull();
});

test('leaving tells the PC once, and what it says afterwards is about nothing', async () => {
  await look(7);
  closeView();
  closeView();
  expect(mockNative.sent).toEqual([['view.close', { view: 7 }]]);
  closed(7, 'window_gone');
  expect(now()).toMatchObject({ window: null, refused: null });
});

test('a turn of the phone is told once, and only when the size is another one', async () => {
  await look(7);
  resizeView(1080, 2400);
  resizeView(2400, 1080);
  resizeView(2400, 1080);
  expect(mockNative.sent).toEqual([['view.resize', { view: 7, w: 2400, h: 1080 }]]);
  expect(now().poster).toBeNull();
});

test('a window that is gone leads back to the list and says so', async () => {
  await look(7);
  closed(6, 'window_minimized');
  expect(now().step).toBe('live');
  closed(7, 'window_gone');
  expect(now()).toMatchObject({ window: null, refused: 'window_gone' });
  showView(NOTES, null);
  expect(now().refused).toBeNull();
});

test('a no of the PC leads back to the list, a line that broke does not', async () => {
  showView(NOTES, null);
  void openView(1080, 2400);
  await refuse('no_encoder');
  expect(now()).toMatchObject({ window: null, refused: 'no_encoder' });

  showView(NOTES, null);
  void openView(1080, 2400);
  useLink.setState({ link: 'GRACE' });
  await refuse('timeout');
  expect(now()).toMatchObject({ window: NOTES, step: 'lost', refused: null });
});

test('after the line broke the picture is asked for again and gets another number', async () => {
  await look(7);
  loseView();
  expect(now()).toMatchObject({ window: NOTES, step: 'lost' });
  void openView(1080, 2400);
  await answer(8);
  expect(now()).toMatchObject({ step: 'live', opened: { view: 8 } });
  closed(7, 'view_replaced');
  expect(now().step).toBe('live');
});

test('a picture whose channel the PC gave up is asked for again', async () => {
  await look(7);
  closed(7, 'lost');
  expect(now()).toMatchObject({ window: NOTES, step: 'lost' });
});

const FILM: PcWindow = { ...NOTES, id: 'w2b', app: 'Player', resizable: false };
const looked = (window: PcWindow) => {
  showView(window, null);
  const { mode } = now();
  closeView();
  return mode;
};

test('a window keeps its shape until the user wants the phone\'s, and there a finger is a finger', async () => {
  expect(looked(NOTES)).toEqual({ mobile: false, input: 'mouse' });
  expect(looked(FILM)).toEqual({ mobile: false, input: 'mouse' });
  await look(7);
  setViewMode({ mobile: true });
  closeView();
  expect(looked(NOTES)).toEqual({ mobile: true, input: 'touch' });
});

test('what was chosen for a program counts the next time, also after a new start', async () => {
  await look(7);
  setViewMode({ mobile: false });
  expect(now().mode).toEqual({ mobile: false, input: 'mouse' });
  expect(mockNative.sent).toEqual([['view.set', { view: 7, mobile: false, input: 'mouse' }]]);
  setViewMode({ input: 'touch' });
  setViewMode({ mobile: true });
  setViewMode({ mobile: false });
  closeView();
  expect(looked(NOTES)).toEqual({ mobile: false, input: 'touch' });
  expect(looked(FILM)).toEqual({ mobile: false, input: 'mouse' });
  hydrateViews();
  expect(looked(NOTES)).toEqual({ mobile: false, input: 'touch' });
  mockStored.set('views.v1', '{"Notep');
  hydrateViews();
  expect(looked(NOTES)).toEqual({ mobile: false, input: 'mouse' });
});

test('the PC hears of a choice that is not the usual one, and of one made while it was busy', async () => {
  showView(NOTES, null);
  setViewMode({ mobile: true, input: 'mouse' });
  void openView(1080, 2400);
  setViewMode({ mobile: false });
  expect(mockNative.sent).toEqual([]);
  await answer(7);
  expect(mockNative.asked[0]).toEqual(['view.open', expect.objectContaining({ mobile: true })]);
  expect(mockNative.sent).toEqual([['view.set', { view: 7, mobile: false, input: 'mouse' }]]);
});

test('a hundred programs are remembered, the longest unused goes first', () => {
  for (let number = 0; number < 101; number++) {
    showView({ ...NOTES, app: `App ${number}` }, null);
    setViewMode({ input: 'touch' });
    closeView();
  }
  expect(looked({ ...NOTES, app: 'App 0' }).input).toBe('mouse');
  expect(looked({ ...NOTES, app: 'App 1' }).input).toBe('touch');
  expect(looked({ ...NOTES, app: 'App 100' }).input).toBe('touch');
});

test('all of a picture is shown, at the top of a phone that stands', () => {
  expect(inside(2, { x: 10, y: 0, width: 160, height: 100 })).toEqual({ x: 10, y: 10, width: 160, height: 80 });
  expect(inside(0.5, { x: 10, y: 0, width: 160, height: 100 })).toEqual({ x: 65, y: 0, width: 50, height: 100 });
  expect(onGlass(2, { x: 0, y: 30, width: 400, height: 800 })).toEqual({ x: 0, y: 30, width: 400, height: 200 });
  expect(onGlass(2, { x: 0, y: 0, width: 800, height: 600 })).toEqual({ x: 0, y: 100, width: 800, height: 400 });
});

describe('the lens', () => {
  afterEach(closeLens);

  test('is a picture that is over with the finger, and no window', async () => {
    void openLens(900, 900);
    expect(mockNative.asked.at(-1)).toEqual(
      ['view.open', expect.objectContaining({ kind: 'lens', w: 900, h: 900, mobile: false })]);
    await answer(9);
    expect(useLens.getState()).toEqual({ isHeld: true, view: 9, refused: null });
    expect(now().window).toBeNull();
    mockNative.sent = [];
    closeLens();
    closeLens();
    expect(mockNative.sent).toEqual([['view.close', { view: 9 }]]);
  });

  test('a finger that was faster than the PC leaves no picture behind', async () => {
    void openLens(900, 900);
    closeLens();
    mockNative.sent = [];
    await answer(9);
    expect(useLens.getState()).toEqual({ isHeld: false, view: 0, refused: null });
    expect(mockNative.sent).toEqual([['view.close', { view: 9 }]]);
  });

  test('says why there is none, until the finger is up', async () => {
    void openLens(900, 900);
    await refuse('busy');
    expect(useLens.getState()).toEqual({ isHeld: true, view: 0, refused: 'busy' });
    closeLens();
    void openLens(900, 900);
    await answer(9);
    closed(9, 'view_failed');
    expect(useLens.getState()).toMatchObject({ view: 0, refused: 'view_failed' });
  });
});

describe('a window that lies behind another one on the PC', () => {
  const behind = (view: number, on: boolean) => mockNative.hear(JSON.stringify({ t: 'view.behind', view, on }));

  it('is said of the picture that is looked at, and of no other', async () => {
    await look(3);
    behind(2, true);
    expect(now().isBehind).toBe(false);
    behind(3, true);
    expect(now().isBehind).toBe(true);
    behind(3, false);
    expect(now().isBehind).toBe(false);
  });

  it('does not outlive its picture', async () => {
    await look(3);
    behind(3, true);
    closeView();
    await look(4);
    expect(now().isBehind).toBe(false);
  });
});
