import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { LinkInfo, PcState } from '../src/protocol';

const mockStored = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    // App.tsx reads while it is imported, and imports run before the line above.
    getItemSync: (key: string) => mockStored?.get(key) ?? null,
    setItemSync: (key: string, value: string) => mockStored.set(key, value),
  },
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'tr-TR' }] }));
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-keyboard-controller', () => {
  const mock = jest.requireActual('react-native-keyboard-controller/jest');
  const { View } = jest.requireActual('react-native');
  return {
    ...mock,
    KeyboardProvider: View,
    KeyboardEvents: {
      addListener: (_name: string, listener: () => void) => {
        mockNative.keyboardHides = listener;
        return { remove: () => { mockNative.keyboardHides = () => undefined; } };
      },
    },
  };
});
const mockNative = {
  keyboardHides: () => undefined as void,
  send: jest.fn(),
  usePc: jest.fn(),
  openSettings: jest.fn(),
  leavePairing: jest.fn(),
  wake: jest.fn(async () => undefined),
  request: jest.fn(async (_type: string, _json: string) => '{}'),
  forgetPc: jest.fn(async (_id: string) => undefined),
  pairFromLink: jest.fn((_url: string): Promise<void> => new Promise(() => undefined)),
};
jest.mock('../src/native/NativeOpenDex', () => ({
  __esModule: true,
  default: {
    send: (type: string, json: string) => mockNative.send(type, JSON.parse(json)),
    usePc: (id: string) => mockNative.usePc(id),
    openSettings: (page: string) => mockNative.openSettings(page),
    leavePairing: () => mockNative.leavePairing(),
    wake: () => mockNative.wake(),
    request: (type: string, json: string) => mockNative.request(type, json),
    forgetPc: (id: string) => mockNative.forgetPc(id),
    pairFromLink: (url: string) => mockNative.pairFromLink(url),
    snapshot: () => JSON.stringify({ link: null, state: null, motion: { count: 12, p50: 100, p95: 2_500 } }),
    setMode: jest.fn(),
    onLink: () => ({ remove: jest.fn() }),
    onMessage: () => ({ remove: jest.fn() }),
  },
}));
jest.mock('../src/native/PadViewNativeComponent', () => {
  const { View } = jest.requireActual('react-native');
  const PadView = (props: object) => <View testID="pad" {...props} />;
  return { __esModule: true, default: PadView };
});
jest.mock('../src/native/KeyInputNativeComponent', () => {
  const { View } = jest.requireActual('react-native');
  const KeyInput = (props: object) => <View testID="keys" {...props} />;
  return { __esModule: true, default: KeyInput };
});

import App from '../src/App';
import { applyCaret, useLink } from '../src/state/link';
import { applyDigits, onPairUrl, stopPairing } from '../src/state/pairing';
import { useSettings } from '../src/state/settings';
import { useTips } from '../src/state/tips';
import { colors } from '../src/theme';

const PC = { id: '0123456789abcdef', name: 'Desk', version: '0.9.5', endpoint: '' };
const KNOWN = { id: PC.id, name: 'Desk', wired: true, valid: true };
const OTHER = { id: 'fedcba9876543210', name: 'Laptop', wired: false, valid: true };
const STATE = { control: 'on', lock: 'open', scroll_natural: false } as PcState;

const connect = (link: Partial<LinkInfo>, state: PcState | null = STATE) =>
  act(() => useLink.setState({ link: 'CONNECTED', pc: PC, state, ...link }));

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });      // worklets reach React by it
  mockStored.clear();
  jest.clearAllMocks();
  useLink.setState({ link: 'IDLE', reason: null, line: null, rtt: null, pc: PC, pcs: [KNOWN], state: null, caret: null });
  useTips.setState({ done: ['move', 'scroll'], shortcut: 'unseen' });
  useSettings.setState({ pointerSpeed: 1, scrollSpeed: 1, scrollNatural: null });
  await render(<App />);
});
afterEach(() => jest.useRealTimers());

test('the pad takes fingers only while the PC may be controlled', async () => {
  expect(screen.getByTestId('pad').props.enabled).toBe(false);
  await connect({});
  expect(screen.getByTestId('pad').props.enabled).toBe(true);
  await connect({}, { ...STATE, lock: 'locked' });
  expect(screen.getByTestId('pad').props.enabled).toBe(false);
  await connect({ link: 'GRACE' });
  expect(screen.getByTestId('pad').props.enabled).toBe(false);
});

test('the pill names the PC and shows with a full dot that it is there', async () => {
  expect(screen.getByText('Bağlı değil')).toBeTruthy();
  const isFull = () => screen.getByTestId('dot').props.style.some((style: object) => 'backgroundColor' in style);
  expect(isFull()).toBe(false);
  await connect({});
  expect(screen.getByText('Desk')).toBeTruthy();
  expect(isFull()).toBe(true);
});

test("the pad scrolls the PC's way until the user chooses", async () => {
  expect(screen.getByTestId('pad').props.scrollNatural).toBe(true);
  await connect({});
  expect(screen.getByTestId('pad').props.scrollNatural).toBe(false);
  await fireEvent.press(screen.getByText('Doğal kaydırma'));
  expect(screen.getByTestId('pad').props.scrollNatural).toBe(true);
  expect(useSettings.getState().scrollNatural).toBe(true);
});

test('a slider follows the finger and decides when it lifts', async () => {
  const track = screen.getByTestId('İmleç hızı');
  const at = (locationX: number) => ({ nativeEvent: { locationX } });
  await fireEvent.layout(track, { width: 224 });
  await fireEvent(track, 'responderGrant', at(112));
  await fireEvent(track, 'responderMove', at(500));
  expect(screen.getByText('×2.50')).toBeTruthy();
  expect(useSettings.getState().pointerSpeed).toBe(1);
  await fireEvent(track, 'responderRelease', at(12));
  expect(useSettings.getState().pointerSpeed).toBeCloseTo(0.4);
  expect(screen.getByTestId('pad').props.pointerSpeed).toBeCloseTo(0.4);
});

test('a screen reader moves a slider in steps, and the middle of a factor is 1', async () => {
  const slider = screen.getByLabelText('Kaydırma hızı');
  for (let i = 0; i < 3; i++) {
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  }
  expect(useSettings.getState().scrollSpeed).toBeCloseTo(10 ** (3 / 20));
  for (let i = 0; i < 20; i++) {
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  }
  expect(useSettings.getState().scrollSpeed).toBeCloseTo(0.3);
});

test('the trial shows the waiting times', async () => {
  await act(() => jest.advanceTimersByTime(1_000));
  expect(screen.getByText('12 paket · p50 0.1 ms · p95 2.5 ms')).toBeTruthy();
});

// --- the status ---

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

test('what is in the way comes with its button', async () => {
  await connect({ link: 'WAITING', reason: 'pc_asleep' }, null);
  await press('Uyandır');
  expect(mockNative.wake).toHaveBeenCalled();
  expect(screen.getByText('Uyandırma yollandı, PC birazdan açılır')).toBeTruthy();
  await act(() => jest.advanceTimersByTime(6_000));
  expect(screen.getByText('PC uyuyor')).toBeTruthy();
  await connect({ link: 'WAITING', reason: 'no_answer' }, null);
  await press('Yeniden dene');
  expect(mockNative.usePc).toHaveBeenCalledWith(PC.id);
  await connect({ link: 'WAITING', reason: 'no_network' }, null);
  await press('Ağ ayarı');
  expect(mockNative.openSettings).toHaveBeenCalledWith('network');
});

test('a refusal is said in words', async () => {
  mockNative.request.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'need_adb' }));
  await connect({ link: 'WAITING', reason: 'proto_app_old' }, null);
  await press('Güncelle');
  expect(screen.getByText('Güncellemek için PC\'ye USB ile bağla')).toBeTruthy();
});

test('the sheet explains, and names the line and the delay', async () => {
  await connect({ line: 'wifi', rtt: 7 }, { ...STATE, lock: 'locked' });
  await fireEvent.press(screen.getByText('PC kilitli'));
  expect(screen.getByText(/Kilidi PC'de aç/)).toBeTruthy();
  expect(screen.getByText('Yerel ağ')).toBeTruthy();
  expect(screen.getByText('Gecikme 7 ms')).toBeTruthy();
  await press('Kapat');
  expect(screen.queryByText('Yerel ağ')).toBeNull();
});

test('another PC is chosen with a touch, and forgotten only after a question', async () => {
  await connect({ pcs: [KNOWN, OTHER] });
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Laptop'));
  expect(mockNative.usePc).toHaveBeenCalledWith(OTHER.id);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Unut' })[1]!);
  expect(screen.getByText(/Laptop ile yeniden bağlanmak/)).toBeTruthy();
  expect(mockNative.forgetPc).not.toHaveBeenCalled();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Unut' })[1]!);
  expect(mockNative.forgetPc).toHaveBeenCalledWith(OTHER.id);
});

// --- adding a PC ---

const LINK = 'opendex://pair?d=abcdefghijklmnop';

test('without a PC both ways are explained', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  expect(screen.getByText('USB ile')).toBeTruthy();
  expect(screen.getByText('Kablosuz')).toBeTruthy();
  expect(screen.queryByTestId('pad')).toBeNull();
});

test('the digits are shown until the PC has agreed', async () => {
  let agree = () => undefined as void;
  mockNative.pairFromLink.mockImplementationOnce(() => new Promise((resolve) => { agree = resolve; }));
  await act(async () => void onPairUrl(LINK));
  expect(screen.getByText('PC\'ye ulaşılıyor')).toBeTruthy();
  await act(() => applyDigits('0482'));
  expect(screen.getByText('0482')).toBeTruthy();
  await act(async () => agree());
  expect(screen.getByTestId('pad')).toBeTruthy();
});

test('a used link is not taken again, a new one ends the old one', async () => {
  await act(async () => void onPairUrl(LINK));
  await act(async () => void onPairUrl(LINK));
  expect(mockNative.pairFromLink).toHaveBeenCalledTimes(1);
  mockNative.pairFromLink.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'pair_closed' }));
  await act(async () => void onPairUrl(`${LINK}q`));
  expect(screen.getByText('Eşleme süresi doldu')).toBeTruthy();
  await press('Kapat');
  expect(screen.getByTestId('pad')).toBeTruthy();
});

test('leaving tells the native side', async () => {
  await act(async () => void onPairUrl(LINK));
  await press('Vazgeç');
  expect(mockNative.leavePairing).toHaveBeenCalled();
  await act(() => stopPairing());
});

// --- the first tips ---

test('a tip ends with the gesture that it teaches', async () => {
  await act(() => useTips.setState({ done: [] }));
  await connect({});
  const pad = screen.getByTestId('pad');
  expect(screen.getByText(/İmleci oynatmak/)).toBeTruthy();
  await fireEvent(pad, 'padGesture', { nativeEvent: { name: 'move' } });
  expect(screen.getByText(/Sayfayı kaydırmak/)).toBeTruthy();
  await press('Geç');
  expect(screen.queryByText(/Sayfayı kaydırmak/)).toBeNull();
  expect(JSON.parse(mockStored.get('tips.v1')!).done).toEqual(['move', 'scroll']);
});

test('a shortcut of the phone that takes gestures is said once', async () => {
  await connect({});
  const pad = screen.getByTestId('pad');
  await fireEvent(pad, 'padNotice', { nativeEvent: { code: 'gesture_taken' } });
  await press('Ayara git');
  expect(mockNative.openSettings).toHaveBeenCalledWith('general');
  await fireEvent(pad, 'padNotice', { nativeEvent: { code: 'gesture_taken' } });
  expect(screen.queryByText(/kısayolu/)).toBeNull();
});

// --- typing ---

const field = () => screen.getByTestId('keys', { includeHiddenElements: true });
const caret = (editable: boolean, password = false) => act(() => applyCaret({ editable, password }));
const pressKey = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

test('a click into a text box brings the keyboard, one beside it does not take it away', async () => {
  await connect({});
  expect(field().props.active).toBe(false);
  await caret(true);
  expect(field().props.active).toBe(true);
  await caret(false);
  expect(field().props.active).toBe(true);
  expect(screen.getByText('Ctrl')).toBeTruthy();
});

test('whoever closes the keyboard is left alone for a while', async () => {
  await connect({});
  await caret(true);
  await act(() => mockNative.keyboardHides());
  expect(field().props.active).toBe(false);
  await act(() => jest.advanceTimersByTime(9_000));
  await caret(true);
  expect(field().props.active).toBe(false);
  await act(() => jest.advanceTimersByTime(2_000));
  await caret(true);
  expect(field().props.active).toBe(true);
});

test('nothing is typed on a PC that may not be controlled', async () => {
  await connect({}, { ...STATE, control: 'off' });
  await caret(true);
  expect(field().props.active).toBe(false);
  await connect({});
  expect(field().props.active).toBe(false);
  await caret(true);
  await connect({ link: 'GRACE' });
  expect(field().props.active).toBe(false);
  await connect({});
  expect(field().props.active).toBe(true);
  await connect({}, { ...STATE, lock: 'locked' });
  await connect({});
  expect(field().props.active).toBe(false);
});

test('a modifier is for one key, and with a second touch until the third', async () => {
  await connect({});
  await caret(true);
  await pressKey('Ctrl');
  await pressKey('Shift');
  await pressKey('Shift');
  expect(field().props).toMatchObject({ onceMods: 'ctrl', lockedMods: 'shift' });
  await pressKey('Sol');
  expect(mockNative.send).toHaveBeenLastCalledWith('key', { key: 'left', mods: ['ctrl', 'shift'] });
  await pressKey('Sol');
  expect(mockNative.send).toHaveBeenLastCalledWith('key', { key: 'left', mods: ['shift'] });
  await pressKey('Alt');
  await fireEvent(field(), 'shortcut', { nativeEvent: null });
  expect(field().props).toMatchObject({ onceMods: '', lockedMods: 'shift' });
  await pressKey('Shift');
  expect(field().props.lockedMods).toBe('');
});

test('the field begins anew when the text cursor may have moved', async () => {
  await connect({});
  await caret(true);
  const before = field().props.moved;
  await fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name: 'move' } });
  expect(field().props.moved).toBe(before);
  await fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name: 'tap' } });
  await pressKey('Tab');
  expect(field().props.moved).toBe(before + 2);
});

test('what was typed is shown and then steps back', async () => {
  await connect({});
  await caret(true, true);
  expect(field().props.password).toBe(true);
  await caret(true);
  await fireEvent(field(), 'preview', { nativeEvent: { text: 'Merhaba.' } });
  const colour = () => screen.getByText('Merhaba.').props.style[1].color;
  expect(colour()).toBe(colors.pad.text);
  await act(() => jest.advanceTimersByTime(5_000));
  expect(colour()).toBe(colors.pad.muted);
  expect([...mockStored.values()].join()).not.toContain('Merhaba');
});
