import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet, View } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { useDrift } from '../src/lib/drift';
import type { DevretItem, LinkInfo, PcState, PcWindow, Source } from '../src/protocol';

const mockStored = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    // App.tsx reads while it is imported, and imports run before the line above.
    getItemSync: (key: string) => mockStored?.get(key) ?? null,
    setItemSync: (key: string, value: string) => mockStored.set(key, value),
  },
}));
jest.mock('expo-localization', () => {
  const turkish = () => [{ languageTag: 'tr-TR' }];
  return { getLocales: turkish, useLocales: turkish };
});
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
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/lib/module/mock'));
/** The worklets run here, so what the pad says reaches them like any other event. */
jest.mock('react-native-reanimated', () => {
  const real = jest.requireActual('react-native-reanimated');
  return {
    ...real,
    __esModule: true,
    default: real.default,
    useEvent: (handler: (event: object) => void) => (event: { nativeEvent: object }) => handler(event.nativeEvent),
  };
});
const mockCamera = { granted: true, canAskAgain: true, ask: jest.fn() };
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  return { CameraView: View, useCameraPermissions: () => [mockCamera, mockCamera.ask] };
});
/** Whoever asked last is asked first, until one says that it has done something. */
const mockBacks: (() => boolean)[] = [];
jest.mock('react-native/Libraries/Utilities/BackHandler', () => ({
  __esModule: true,
  default: {
    addEventListener: (_name: string, listener: () => boolean) => {
      mockBacks.push(listener);
      return { remove: () => void mockBacks.splice(mockBacks.indexOf(listener), 1) };
    },
  },
}));
const back = () => act(() => void [...mockBacks].reverse().some((listener) => listener()));
const mockNative = {
  keyboardHides: () => undefined as void,
  send: jest.fn(),
  copy: jest.fn(),
  addTile: jest.fn(),
  addShortcut: jest.fn(),
  setMode: jest.fn(),
  setVolumeTarget: jest.fn(),
  usePc: jest.fn(),
  disconnect: jest.fn(),
  openSettings: jest.fn(),
  setLanguage: jest.fn(),
  leavePairing: jest.fn(),
  wake: jest.fn(async () => undefined),
  request: jest.fn(async (_type: string, _json: string) => '{}'),
  outbox: jest.fn(),
  forgetPc: jest.fn(async (_id: string) => undefined),
  pairFromLink: jest.fn((_url: string): Promise<void> => new Promise(() => undefined)),
};
jest.mock('../src/native/NativeOpenDex', () => ({
  __esModule: true,
  default: {
    send: (type: string, json: string) => mockNative.send(type, JSON.parse(json)),
    usePc: (id: string) => mockNative.usePc(id),
    disconnect: (what: string) => mockNative.disconnect(what),
    openSettings: (page: string) => mockNative.openSettings(page),
    leavePairing: () => mockNative.leavePairing(),
    setLanguage: (tag: string) => mockNative.setLanguage(tag),
    wake: () => mockNative.wake(),
    request: (type: string, json: string) => mockNative.request(type, json),
    forgetPc: (id: string) => mockNative.forgetPc(id),
    pairFromLink: (url: string) => mockNative.pairFromLink(url),
    snapshot: () => JSON.stringify({ screen: { xdpi: 400, ydpi: 400 }, app: { version: 1, sdk: 36, brand: 'POCO', model: 'X7', off_home: true, waits: true }, link: null, state: null, pictures: {}, locked: false, motion: { count: 12, p50: 100, p95: 2_500 } }),
    setMode: (json: string) => mockNative.setMode(JSON.parse(json)),
    addTile: () => mockNative.addTile(),
    addShortcut: () => mockNative.addShortcut(),
    haptic: jest.fn(),
    setVolumeTarget: (json: string) => mockNative.setVolumeTarget(json),
    onVolume: () => ({ remove: jest.fn() }),
    onFiles: () => ({ remove: jest.fn() }),
    outbox: (action: string, id: string) => mockNative.outbox(action, id),
    copy: (text: string) => mockNative.copy(text),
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
jest.mock('../src/native/ScreenViewNativeComponent', () => {
  const { View } = jest.requireActual('react-native');
  const ScreenView = (props: object) => <View testID="live" {...props} />;
  return { __esModule: true, default: ScreenView };
});
jest.mock('../src/native/EdgeNativeComponent', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});

import App from '../src/App';
import { contextButtons, GUTTER } from '../src/components/ContextStrip';
import { onGlass } from '../src/lib/fit';
import { TabBar } from '../src/components/TabBar';
import { itemAt } from '../src/components/TabPeek';
import { applyCaret, applyPower, useLink } from '../src/state/link';
import { applyKey, applySources, closeQuick, openQuick, setQuick, showList, useMedia } from '../src/state/media';
import { useChosen } from '../src/state/language';
import { applyDigits, onPairUrl, pairWith, stopPairing } from '../src/state/pairing';
import { useFiles, type Sent } from '../src/state/files';
import { usePcStore } from '../src/state/pc';
import { setSetting, START, useSettings } from '../src/state/settings';
import { foldBar, setTab, useTab } from '../src/state/tab';
import { LESSONS } from '../src/lib/gestures';
import { hydrateTips, timesOf, useTips } from '../src/state/tips';
import { applyViewClosed, applyViewOpened, closeView, hydrateViews } from '../src/state/view';
import { colors, settle } from '../src/theme';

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
  useLink.setState({ link: 'IDLE', reason: null, line: null, rtt: null, pc: PC, pcs: [KNOWN], state: null, caret: null, countdown: null, isEnded: false });
  useTips.setState({ done: ['move', 'scroll', 'keyboard', 'adjust', 'tab_slide'], shortcut: 'unseen', hasAskedTile: true });
  useSettings.setState(START);
  closeQuick();
  useMedia.setState({ items: [], volume: null, video: null, key: null, before: null, waiting: null });
  usePcStore.setState({ windows: null, picked: null, devret: null, pictures: {} });
  useFiles.setState({ items: [], seen: 0 });
  setTab('pad');
  closeView();
  hydrateViews();
  await render(<App />);
});
afterEach(async () => {
  await cleanup();
  jest.advanceTimersByTime(100);                             // what moved lets go only in the next frame, and would run on in every later test
  jest.useRealTimers();
});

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

test('two fingers scroll as on a phone, whatever the PC has, until the user chooses', async () => {
  await connect({});
  expect(screen.getByTestId('pad').props.scrollNatural).toBe(true);
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Ayarlar'));
  expect(screen.getByText('Parmaklarını yukarı götürünce sayfanın aşağısı gelir')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: 'Tekerlek gibi' }));
  expect(screen.getByTestId('pad', { includeHiddenElements: true }).props.scrollNatural).toBe(false);
  expect(screen.getByText('Parmaklarını yukarı götürünce sayfanın başına gidilir')).toBeTruthy();
  expect(useSettings.getState().scrollNatural).toBe(false);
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
  expect(screen.getByText('Yerel ağ · Gecikme 7 ms')).toBeTruthy();
  // The pad works without OpenDeX, and "connected" alone was taken for all of it.
  await connect({ line: 'wifi', rtt: 7 }, { ...STATE, opendex: 'off' });
  expect(screen.getByText('Yerel ağ · Gecikme 7 ms · OpenDeX kapalı')).toBeTruthy();
  await press('Kapat');
  expect(screen.queryByText(/Yerel ağ/)).toBeNull();
});

test('a countdown turns the row into the way back', async () => {
  await connect({}, { ...STATE, can_sleep: true });
  await fireEvent.press(screen.getByText('Desk'));
  await press("PC'yi kilitle");
  expect(mockNative.request).toHaveBeenLastCalledWith('power', '{"act":"lock"}');
  await act(() => applyPower('lock', 4));
  await press('Vazgeç (4)');
  expect(mockNative.request).toHaveBeenLastCalledWith('power', '{"act":"cancel"}');
  expect(screen.getByRole('button', { name: "PC'yi uyut" })).toBeTruthy();
  await act(() => applyPower('lock', -1));
  await connect({}, { ...STATE, lock: 'locked', can_sleep: false });
  expect(screen.queryByText("PC'yi kilitle")).toBeNull();
  expect(screen.queryByText("PC'yi uyut")).toBeNull();
});

test('every text is made anew when the display has another density', async () => {
  await connect({});
  const before = screen.getByText('Desk');
  const emit = (scale: number) => act(() => void Dimensions.set({
    window: { width: 253, height: 700, scale, fontScale: 1 }, screen: { width: 253, height: 700, scale, fontScale: 1 },
  }));
  await emit(3);
  const same = screen.getByText('Desk');
  await emit(1.5);
  expect(screen.getByText('Desk')).not.toBe(same);
  expect(before).toBeTruthy();
});

test('the light goes down only while there is nothing to read', async () => {
  const idle = () => mockNative.setMode.mock.calls.map(([mode]) => mode.idle).filter((is) => is !== undefined).at(-1);
  await act(() => useTips.setState({ done: [] }));
  await connect({});
  expect(idle()).toBeUndefined();
  await act(() => useTips.setState({ done: ['move', 'scroll', 'keyboard', 'adjust'] }));
  expect(idle()).toBe(true);
  await fireEvent.press(screen.getByText('Desk'));
  expect(idle()).toBe(false);
  await press('Kapat');
  expect(idle()).toBe(true);
  await connect({ link: 'GRACE' });
  expect(idle()).toBe(false);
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

test('the sheet ends the connection, and only one that is there', async () => {
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await press('Bağlantıyı kes');
  expect(mockNative.disconnect).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Bilgisayarlar')).toBeNull();   // it would lie over the screen that says so
  await connect({ link: 'IDLE' }, null);
  expect(screen.queryByRole('button', { name: 'Bağlantıyı kes' })).toBeNull();
  expect(screen.getByText('Bağlantı kesildi')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Bağlan' }).length).toBeGreaterThan(0);
});

const toggle = (name: string) => fireEvent.press(screen.getByRole('switch', { name }));

test('the touchpad can go and leave the apps on the PC', async () => {
  await connect({}, { ...STATE, opendex: 'running', phone: 'ready' });
  await fireEvent.press(screen.getByText('Desk'));
  await toggle("PC'yi yönet");
  expect(mockNative.disconnect).toHaveBeenLastCalledWith('control');
  await connect({ link: 'IDLE' }, null);
  expect(screen.getByText('PC kontrolü kapalı')).toBeTruthy();
  await press('Uygulamaları da kes');
  expect(mockNative.disconnect).toHaveBeenLastCalledWith('apps');
  expect(screen.getByText('Bağlantı kesildi')).toBeTruthy();
});

test('the apps can go and leave the touchpad, and come back', async () => {
  await connect({}, { ...STATE, opendex: 'running', phone: 'ready' });
  await fireEvent.press(screen.getByText('Desk'));
  await toggle("Uygulamalarım PC'de");
  expect(mockNative.disconnect).toHaveBeenLastCalledWith('apps');
  expect(screen.queryByTestId('outage')).toBeNull();
  await connect({}, { ...STATE, opendex: 'running', phone: 'none' });
  await act(() => jest.advanceTimersByTime(10));
  await toggle("Uygulamalarım PC'de");
  expect(mockNative.request).toHaveBeenLastCalledWith('opendex.repair', expect.anything());
});

test('quitting asks once', async () => {
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await press("OpenDeX'i kapat");
  expect(mockNative.disconnect).not.toHaveBeenCalled();
  await press("OpenDeX'i kapat");
  expect(mockNative.disconnect).toHaveBeenLastCalledWith('quit');
});

test('a tab without the PC leads back to what is wrong', async () => {
  await connect({});
  await connect({ link: 'WAITING', reason: 'pc_off' });
  await press('Kapat');
  expect(screen.queryByTestId('outage')).toBeNull();
  await fireEvent.press(screen.getAllByText('Bağlantı ekranını aç')[0]!);
  expect(screen.queryByTestId('outage')).not.toBeNull();
});

// --- the PC cannot be reached ---

const tick = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const isOut = () => screen.queryByTestId('outage') !== null;

test('a line that is gone gets the whole screen after half a minute, however often it is tried', async () => {
  await connect({});
  await connect({ link: 'GRACE' });
  await tick(3_000);
  for (let at = 0; at < 5; at++) {
    await connect({ link: 'CONNECTING' });
    await tick(1_000);
    await connect({ link: 'WAITING', reason: 'no_answer' });
    await tick(4_000);
  }
  expect(isOut()).toBe(false);                               // 28 seconds
  await tick(2_000);
  expect(isOut()).toBe(true);
  expect(screen.getByLabelText("Telefonun ağı: Çalışıyor")).toBeTruthy();
  expect(screen.getByLabelText("PC'ye giden yol: Sorun burada")).toBeTruthy();
  expect(screen.getByLabelText("PC'deki OpenDeX: Bilinmiyor")).toBeTruthy();
  expect(screen.queryByText('Uygulama pencereleri')).toBeNull();
  await tick(5 * 60_000);
  expect(screen.getByText('Hâlâ bağlanamadı')).toBeTruthy();
  await connect({});
  await tick(1_000);
  await connect({ link: 'GRACE' });                          // it was there for a second only
  await tick(5_000);
  expect(isOut()).toBe(true);
  await connect({});
  await tick(3_100);
  expect(isOut()).toBe(false);
});

test('what is certain is said at once, and one that is back in time never covers anything', async () => {
  await connect({});
  await connect({ link: 'GRACE' });
  await tick(29_000);
  await connect({});
  await tick(10_000);
  expect(isOut()).toBe(false);
  await connect({ link: 'WAITING', reason: 'no_network' }, null);
  expect(isOut()).toBe(true);
  expect(screen.getByLabelText('Telefonun ağı: Sorun burada')).toBeTruthy();
  await connect({ link: 'CONNECTING' }, null);
  expect(screen.getByText('Wi-Fi kapalı')).toBeTruthy();     // it does not flicker while it is tried
  await press('Kapat');
  expect(isOut()).toBe(false);
});

test('coming back to the app begins the count anew', async () => {
  await connect({ link: 'WAITING', reason: 'no_answer' }, null);
  await connect({ link: 'IDLE' }, null);
  await tick(3_600_000);
  expect(isOut()).toBe(false);
  await connect({ link: 'CONNECTING' }, null);
  await tick(5_000);
  expect(isOut()).toBe(false);
});

test('what does not work between OpenDeX and the phone stands where it is missed', async () => {
  await act(() => setTab('devret'));
  await act(() => usePcStore.setState({ devret: { phone: 'this', items: [] } }));
  const now = (state: Partial<PcState>) => connect({}, { ...STATE, phone: 'ready', helper: 'ok', stuck: 0, ...state });
  await now({ phone: 'waiting_permission' });
  expect(screen.getByText('Bu telefonda çıkan USB sorusuna izin ver')).toBeTruthy();
  await act(() => usePcStore.setState({ devret: { phone: 'this', items: [{ id: 'win-1', package: 'com.example.notes', name: 'Notes', where: 'pc', front: false, locked: false, icon: 'icon:n' }] } }));
  await now({ opendex: 'reconnecting', phone: 'lost' });
  expect(screen.queryByText('Onar')).toBeNull();
  await tick(30_000);
  expect(screen.getByText('Uygulama pencereleri bağlanamıyor')).toBeTruthy();
  await press('Onar');
  expect(mockNative.request).toHaveBeenLastCalledWith('opendex.repair', '{}');
  await now({ helper: 'down' });
  expect(screen.getByText('Bildirim ve medya durdu')).toBeTruthy();
  await now({ stuck: 2 });
  expect(screen.getByText('Açılamayan pencere: 2')).toBeTruthy();
  expect(isOut()).toBe(false);
});

// --- adding a PC ---

const LINK = 'opendex://pair?d=abcdefghijklmnop';

test('the app reads the code itself, and the same one again when the first try failed', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  const see = (data: string) => fireEvent(screen.getByTestId('camera'), 'barcodeScanned', { data });
  await press('Kodu okut');
  await see('WIFI:T:ADB;S:studio-x;P:123;;');
  expect(screen.getByText(/başka bir kod/)).toBeTruthy();
  expect(mockNative.pairFromLink).not.toHaveBeenCalled();
  await back();
  expect(screen.queryByTestId('camera')).toBeNull();
  for (const times of [1, 2]) {
    await press('Kodu okut');
    await see(LINK);
    expect(mockNative.pairFromLink).toHaveBeenCalledTimes(times);
    expect(screen.queryByTestId('camera')).toBeNull();
    await act(() => stopPairing());
  }
});

test('without the camera it says what it is for and asks', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  mockCamera.granted = false;
  await press('Kodu okut');
  expect(screen.queryByTestId('camera')).toBeNull();
  await press('Kameraya izin ver');
  expect(mockCamera.ask).toHaveBeenCalled();
  mockCamera.granted = true;
});

test('without a PC both ways are explained', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  expect(screen.getByRole('button', { name: 'Kodu okut' })).toBeTruthy();
  expect(screen.queryByText(/USB kablosuyla/)).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'USB ile' }));
  expect(screen.getByText(/USB kablosuyla/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Kodu okut' })).toBeNull();
  expect(screen.queryByTestId('pad')).toBeNull();
});

test('the first screen puts OpenDeX on the home screen, and says why it may not be there', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  await fireEvent.press(screen.getByText('Ana ekrana ekle'));
  expect(mockNative.addShortcut).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Ana ekran kısayolları/)).toBeTruthy();
});

test('the language is chosen before anything else, and Android keeps it', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  await press('Dil: Türkçe');
  expect(screen.getByRole('radio', { name: 'Türkçe' }).props.accessibilityState.checked).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: 'Deutsch' }));
  expect(mockNative.setLanguage).toHaveBeenLastCalledWith('de');
  await press('Dil: Türkçe');
  await press('Telefonun dili');
  expect(mockNative.setLanguage).toHaveBeenLastCalledWith('');
});

test('an Android without a language for each app leaves it to us', async () => {
  await connect({ link: 'UNPAIRED', pc: null, pcs: [] }, null);
  await act(() => useChosen.setState({ language: 'en' }));
  expect(screen.getByText('Connect this phone to your PC')).toBeTruthy();
  await act(() => useChosen.setState({ language: null }));
  expect(screen.getByText("Telefonunu PC'ne bağla")).toBeTruthy();
});

test('a link from outside the app pairs with nobody until the user agrees', async () => {
  await act(async () => void onPairUrl(LINK));
  expect(screen.getByText('Bilgisayara bağlansın mı?')).toBeTruthy();
  expect(mockNative.pairFromLink).not.toHaveBeenCalled();
  await press('Vazgeç');
  expect(screen.getByTestId('pad')).toBeTruthy();
  expect(mockNative.pairFromLink).not.toHaveBeenCalled();
  await act(async () => void onPairUrl(`${LINK}r`));
  await press('Bağlan');
  expect(mockNative.pairFromLink).toHaveBeenCalledWith(`${LINK}r`);
  await act(() => stopPairing());
});

test('the digits are shown until the PC has agreed', async () => {
  let agree = () => undefined as void;
  mockNative.pairFromLink.mockImplementationOnce(() => new Promise((resolve) => { agree = resolve; }));
  await act(async () => void pairWith(LINK));
  expect(screen.getByText('PC\'ye ulaşılıyor')).toBeTruthy();
  await act(() => applyDigits('0482'));
  expect(screen.getByLabelText('0 4 8 2')).toBeTruthy();
  await act(async () => agree());
  expect(screen.getByTestId('pad')).toBeTruthy();
});

test('a used link is not taken again, a new one ends the old one', async () => {
  await act(async () => void onPairUrl(LINK));
  await press('Bağlan');
  await act(async () => void onPairUrl(LINK));
  expect(mockNative.pairFromLink).toHaveBeenCalledTimes(1);
  mockNative.pairFromLink.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'pair_closed' }));
  await act(async () => void onPairUrl(`${LINK}q`));
  await press('Bağlan');
  expect(screen.getByText('Eşleme süresi doldu')).toBeTruthy();
  await press('Yeniden okut');
  expect(screen.getByTestId('camera')).toBeTruthy();
  await back();
  await press('Kapat');
  expect(screen.getByTestId('pad')).toBeTruthy();
});

test('leaving tells the native side', async () => {
  await act(async () => void pairWith(LINK));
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
  expect(JSON.parse(mockStored.get('tips.v1')!).done).toEqual(['move', 'scroll', 'keyboard', 'adjust']);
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

test('a text box of an earlier click does not bring the keyboard to a screen that opens later', async () => {
  await connect({});
  await act(() => { useLink.setState({ caret: { editable: true, password: false } }); });
  await act(() => mockNative.keyboardHides());
  await act(() => jest.advanceTimersByTime(20_000));
  await screen.rerender(<App key="again" />);
  expect(field().props.active).toBe(false);
});

test('a click into the same text box brings a closed keyboard back, a late answer does not', async () => {
  await connect({});
  await caret(true);
  await act(() => mockNative.keyboardHides());
  expect(field().props.active).toBe(false);
  await act(() => jest.advanceTimersByTime(300));
  await caret(true);
  expect(field().props.active).toBe(false);
  await act(() => jest.advanceTimersByTime(700));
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

// --- around the pad ---

const areas = () => JSON.parse(screen.getByTestId('pad').props.buttons) as { id: string; x: number; y: number }[];
const strip = (name: 'off' | 'left') => act(() => setSetting('sideStrip', name));

test('the pad feels its buttons, and a left hand finds them on its side', async () => {
  await connect({});
  const [keyboard] = areas();
  expect(keyboard?.id).toBe('keyboard');
  await strip('left');
  expect(areas()[0]!.x).toBeLessThan(keyboard!.x);
  await fireEvent(screen.getByTestId('pad'), 'padButton', { nativeEvent: { id: 'keyboard' } });
  expect(field().props.active).toBe(true);
  expect(timesOf('keyboard')).toBeGreaterThan(0);
  expect(screen.queryByTestId('draws.pad.keyboard')).toBeNull();
});

test('nothing stands still for ever on a black screen', async () => {
  useDrift.setState({ x: 0, y: 0 });
  await connect({});
  jest.spyOn(Math, 'random').mockReturnValue(1);
  const before = areas()[0]!;
  await act(() => jest.advanceTimersByTime(60_000));
  expect([areas()[0]!.x - before.x, areas()[0]!.y - before.y]).toEqual([3, 3]);
  jest.restoreAllMocks();
});

test('with a screen reader everything is a button', async () => {
  await connect({});
  expect(screen.queryByRole('button', { name: 'Klavye' })).toBeNull();
  await fireEvent(screen.getByTestId('pad'), 'padAccess', { nativeEvent: { on: true } });
  await press('Aşağı kaydır');
  expect(mockNative.send).toHaveBeenLastCalledWith('key', { key: 'pagedown', mods: [] });
  await press('Klavye');
  expect(field().props.active).toBe(true);
});

test('the PC is told once which screen is in front, and again when it comes back', async () => {
  const told = () => mockNative.send.mock.calls.filter(([type]) => type === 'surface').map(([, message]) => message.name);
  await connect({});
  await connect({ rtt: 4 });
  expect(told()).toEqual(['pad']);
  await connect({ link: 'RECONNECTING' });
  await connect({});
  expect(told()).toEqual(['pad', 'pad']);
});

test('back closes the sheet, and on the pad it does nothing', async () => {
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Hareketler'));
  expect(screen.getByText('Dört parmakla dokun')).toBeTruthy();
  await back();
  expect(screen.queryByText('Dört parmakla dokun')).toBeNull();
  await back();
  expect(screen.getByTestId('pad').props.enabled).toBe(true);
});

test('the PC says what can be felt only when that was chosen, and never to a phone that does not vibrate', async () => {
  const told = () => mockNative.send.mock.calls.filter(([type]) => type === 'prefs').map(([, message]) => message.feel);
  await connect({});
  expect(told()).toEqual([false]);
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Ayarlar'));
  await fireEvent.press(screen.getByRole('switch', { name: 'Hissedilen masaüstü' }));
  expect(told()).toEqual([false, true]);
  await fireEvent.press(screen.getByRole('switch', { name: 'Titreşim' }));
  expect(told()).toEqual([false, true, false]);
  expect(screen.getByRole('switch', { name: 'Hissedilen masaüstü' })).toBeDisabled();
});

test('a finger that rests opens the lens, and lifting it closes it', async () => {
  const say = (name: string) => fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name } });
  await connect({});
  mockNative.request.mockImplementationOnce(async () => JSON.stringify({ ok: true, data: { view: 9 } }));
  await say('lens_start');
  expect(screen.getByTestId('lens').props).toMatchObject({ view: 9, follow: true });
  expect(mockNative.send).not.toHaveBeenCalledWith('surface', { name: 'view' });
  await say('lens_end');
  expect(screen.queryByTestId('lens')).toBeNull();
  expect(mockNative.send).toHaveBeenLastCalledWith('view.close', { view: 9 });

  mockNative.request.mockImplementationOnce(async () => JSON.stringify({ ok: true, data: { view: 10 } }));
  await say('lens_start');
  await connect({ link: 'RECONNECTING' });
  expect(screen.queryByTestId('lens')).toBeNull();
});

test('a setting counts at once', async () => {
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Ayarlar'));
  await fireEvent.press(screen.getByRole('switch', { name: 'Oyun modu' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Arama' }));
  expect(screen.getByTestId('pad', { includeHiddenElements: true }).props)
    .toMatchObject({ gameMode: true, threeTap: 'search' });
  await fireEvent.press(screen.getByText('Özeti kopyala'));
  expect(mockNative.copy).toHaveBeenCalledWith(expect.stringContaining('POCO X7, Android API 36'));
  expect(screen.getByText('Kopyalandı')).toBeTruthy();
});

// --- the volume keys ---

const MAIN_SOUND = {
  id: 'pc:main', side: 'pc', name: '', level: 40, copy: false, playing: false, video: null, order: 0,
} as const;
const hearLevel = (level: number | null) =>
  act(() => applySources({ items: [{ ...MAIN_SOUND, level }], volume: 'pc:main', video: null }));

test('the volume keys turn the PC while its level is known and it may be controlled', async () => {
  const target = () => mockNative.setVolumeTarget.mock.lastCall![0];
  await connect({});
  expect(target()).toBe('');
  await hearLevel(40);
  expect(target()).toBe('{"src":"pc:main","level":40}');
  await hearLevel(null);
  expect(target()).toBe('');
  await hearLevel(40);
  await connect({}, { ...STATE, control: 'off' });
  expect(target()).toBe('');
});

test('a press is shown for a moment, and the level of the PC alone is not', async () => {
  await connect({});
  await hearLevel(40);
  expect(screen.queryByText('PC sesi %40')).toBeNull();
  await act(() => applyKey('pc:main', 42));
  expect(screen.getByText('PC sesi %42')).toBeTruthy();
  await act(() => jest.advanceTimersByTime(1_500));
  expect(screen.queryByText('PC sesi %42')).toBeNull();
});

// --- quick adjust ---

const place = (more: object = {}) =>
  ({ pos: 60_000, len: 600_000, at: 0, now: 0, seekable: true, arrows: false, live: false, ...more });
const CHROME: Source = {
  id: 'pc:app:chrome', side: 'pc', name: 'Chrome', level: 70, copy: false, playing: false, video: place(), order: 2,
};
const RADIO: Source = {
  id: 'phone:app:radio', side: 'phone', name: 'Radyo', level: 30, copy: true, playing: false,
  video: place({ pos: null, len: null, seekable: false, live: true }), order: 1,
};
const hearSources = (...items: Source[]) => act(() => applySources({
  items: [MAIN_SOUND, ...items], volume: 'pc:main', video: items.find((item) => item.video?.seekable)?.id ?? null }));
const target = () => {
  const text: string = screen.getByTestId('pad', { includeHiddenElements: true }).props.adjust;
  return text === '' ? null : JSON.parse(text);
};
const fingers = (phase: string, more: object = {}) => fireEvent(screen.getByTestId('pad'), 'adjust', {
  nativeEvent: { phase, kind: '', value: 0, delta: 0, tier: 1, edge: 0, placement: 0, out: -1, source: 0, ...more } });
const seconds = (count: number) => act(() => jest.advanceTimersByTime(count * 1_000));

async function adjust(...items: Source[]) {
  await connect({});
  await hearSources(...items);
  await fireEvent(screen.getByTestId('pad'), 'padButton', { nativeEvent: { id: 'adjust' } });
}

test('the button opens it with the volume of the PC, and Done closes it', async () => {
  await adjust();
  expect(target()).toMatchObject({ kind: 'volume', src: 'pc:main', level: 40, source: 0 });
  expect(target()).not.toHaveProperty('rows');       // nothing to choose from
  expect(screen.getByText('PC sesi')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'Video' })).toBeNull();
  await press('Bitti');
  expect(target()).toBeNull();
  expect(timesOf('adjust_unused')).toBe(1);
});

test('it closes 8 seconds after the last touch, and not while a finger or the list needs it', async () => {
  await adjust(CHROME);
  await seconds(7.9);
  await fingers('start');
  await seconds(30);
  expect(target()).not.toBeNull();
  await fingers('nothing');
  await seconds(7.9);
  await act(() => showList(true));
  await seconds(30);
  expect(target()).not.toBeNull();
  await press('Kapat');
  await seconds(7.9);
  expect(target()).not.toBeNull();
  await seconds(0.1);
  expect(target()).toBeNull();
});

test('a tap or a swipe from the side closes it', async () => {
  await adjust();
  const gesture = (name: string) => fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name } });
  await gesture('adjust_back');
  expect(target()).toBeNull();
  await act(() => openQuick());
  await fingers('start');
  await fingers('end', { value: 52 });
  expect(target()).toMatchObject({ level: 52 });
  await gesture('adjust_tap');
  expect(target()).toBeNull();
});

test('a level that nobody knows is said and not adjusted', async () => {
  await adjust();
  await hearLevel(null);
  expect(screen.getByText('Ses bilinmiyor')).toBeTruthy();
  expect(target()).not.toHaveProperty('level');
});

test('a video goes where the fingers left it, and back when the PC could not', async () => {
  await adjust(CHROME);
  await fireEvent.press(screen.getByRole('radio', { name: 'Video' }));
  expect(target()).toMatchObject({ kind: 'video', src: CHROME.id, pos: 60_000, len: 600_000, playing: false });
  expect(screen.getByText('1:00')).toBeTruthy();
  await fingers('start');
  expect(screen.getByText('İptal')).toBeTruthy();
  await fingers('end', { value: 200_000, delta: 140_000 });
  expect(screen.getByText('3:20')).toBeTruthy();
  await fireEvent(screen.getByTestId('pad'), 'padNotice', { nativeEvent: { code: 'seek_failed' } });
  expect(screen.getByText('Sarılamadı')).toBeTruthy();
  expect(screen.getByText('1:00')).toBeTruthy();
});

test('a live one cannot be wound, and one that takes steps tells no place', async () => {
  await adjust(RADIO);
  await act(() => setQuick('video'));
  await hearSources({ ...CHROME, video: null }, RADIO);
  await act(() => useMedia.setState({ picked: { volume: null, video: RADIO.id } }));
  expect(screen.getByText('Canlı')).toBeTruthy();
  expect(screen.getByText("Radyo, PC'deki sesi")).toBeTruthy();
  expect(target()).not.toHaveProperty('pos');
  expect(screen.getByRole('button', { name: '10 saniye geri' }).props.accessibilityState.disabled).toBe(true);
  await hearSources(RADIO, { ...CHROME, video: place({ pos: null, len: null, seekable: false, arrows: true }) });
  await act(() => useMedia.setState({ picked: { volume: null, video: CHROME.id } }));
  expect(target()).toMatchObject({ kind: 'arrows', src: CHROME.id });
});

test('the three buttons are for the video also while the volume is chosen', async () => {
  await adjust(CHROME);
  await press('10 saniye ileri');
  expect(mockNative.request).toHaveBeenLastCalledWith(
    'media', JSON.stringify({ src: CHROME.id, act: 'jump', by: 10_000 }));
  await press('Oynat');
  expect(mockNative.request).toHaveBeenLastCalledWith('media', JSON.stringify({ src: CHROME.id, act: 'toggle' }));
});

test('a player with other tracks has a button for each way', async () => {
  await adjust(CHROME);
  expect(screen.queryByRole('button', { name: 'Sonraki parça' })).toBeNull();
  await hearSources({ ...CHROME, video: place({ next: true }) });
  await press('Sonraki parça');
  expect(mockNative.request).toHaveBeenLastCalledWith('media', JSON.stringify({ src: CHROME.id, act: 'next' }));
  expect(screen.getByRole('button', { name: 'Önceki parça' }).props.accessibilityState.disabled).toBe(true);
});

test('the sound of an app of the phone goes to DeX, to the phone or to both', async () => {
  const music: Source = { ...RADIO, name: 'Müzik', id: 'phone:app:music', level: null, copy: false, playing: true, video: place(), where: 'phone' };
  await adjust(music);
  const isOn = (name: string) => within(screen.getByTestId('where')).getByRole('radio', { name }).props.accessibilityState.checked;
  const choose = (name: string) => fireEvent.press(within(screen.getByTestId('where')).getByRole('radio', { name }));
  expect(isOn('Telefon')).toBe(true);
  await choose('Telefon');
  expect(mockNative.request).not.toHaveBeenCalledWith('media', expect.stringContaining('route'));
  await choose('DeX');
  expect(mockNative.request).toHaveBeenLastCalledWith('media', JSON.stringify({ src: music.id, act: 'route', to: 'pc' }));
  expect(isOn('DeX')).toBe(true);
  mockNative.request.mockRejectedValueOnce({ code: 'route_failed' });
  await choose('İkisi');
  expect(isOn('DeX')).toBe(true);          // it did not get there
  await hearSources(CHROME);
  expect(screen.queryByTestId('where')).toBeNull();
});

test('another source is picked with a finger or from the list, and the volume keys follow', async () => {
  await adjust(CHROME, RADIO);
  expect(target()).toMatchObject({ source: 0 });
  const { left, right, at } = target()!.rows;
  expect(at).toHaveLength(6);
  expect(at[1] - at[0]).toBeGreaterThan(at[3] - at[2]);      // the chosen one is the largest
  expect(right).toBeGreaterThan(left);
  await fingers('source_open');
  expect(screen.getByText("Radyo, PC'deki sesi")).toBeTruthy();
  await fingers('source', { source: 1 });
  expect(target()).toMatchObject({ src: 'pc:main' });
  await fingers('source_cancel', { source: 1 });
  expect(target()).toMatchObject({ src: 'pc:main' });
  await fingers('source_open');
  await fingers('source_end', { source: 1 });
  expect(target()).toMatchObject({ src: CHROME.id, level: 70, source: 1 });
  expect(mockNative.setVolumeTarget).toHaveBeenLastCalledWith(JSON.stringify({ src: CHROME.id, level: 70 }));
  await fingers('source_tap', { source: 2 });
  expect(target()).toMatchObject({ src: RADIO.id, level: 30, source: 2 });
  await press('Bitti');
  expect(mockNative.setVolumeTarget).toHaveBeenLastCalledWith(JSON.stringify({ src: 'pc:main', level: 40 }));
});

test('it closes when the PC cannot be controlled any more, and with back', async () => {
  await adjust();
  await connect({ link: 'GRACE' });
  await connect({});
  expect(target()).toBeNull();
  await act(() => openQuick());
  await back();
  expect(target()).toBeNull();
});

// --- apps between the PC and the phone ---

const CHAT: DevretItem = {
  id: 'win-1', package: 'com.example.chat', name: 'Chat', where: 'pc', front: true, locked: false, icon: 'icon:chat',
};
const MAPS: DevretItem = { ...CHAT, id: 'win-2', name: 'Maps', where: 'phone', front: false, icon: 'icon:maps' };
const ON = { ...STATE, opendex: 'running' } as PcState;

const showDevret = async (items: DevretItem[], state: PcState = ON) => {
  await act(() => setTab('devret'));
  await connect({}, state);
  await act(() => usePcStore.setState({ devret: { phone: 'this', items } }));
};
const button = (name: string) => screen.getByRole('button', { name });

test('an app goes to the phone and back', async () => {
  await showDevret([CHAT, MAPS]);
  expect(mockNative.send).toHaveBeenCalledWith('devret.list', {});
  await press('Telefona al');
  expect(mockNative.request).toHaveBeenLastCalledWith('devret.move', '{"id":"win-1","to":"phone"}');
  await press("PC'de aç");
  expect(mockNative.request).toHaveBeenLastCalledWith('devret.move', '{"id":"win-2","to":"pc"}');
});

test('the app in front is taken along, and without one the PC can be locked all the same', async () => {
  await showDevret([CHAT]);
  expect(screen.getByText('Chat telefonda açılır, PC hemen kilitlenir.')).toBeTruthy();
  mockNative.request.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'handoff_failed' }));
  await press('Al ve kilitle');
  expect(screen.getByText('Aktarılamadı')).toBeTruthy();
  expect(screen.queryByText("PC'yi yine de kilitle")).toBeNull();
  mockNative.request.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'no_window' }));
  await press('Al ve kilitle');
  await press("PC'yi yine de kilitle");
  expect(mockNative.request).toHaveBeenLastCalledWith('power', '{"act":"lock"}');
});

test('nothing can be moved behind an app lock or while the phone is being connected again', async () => {
  await showDevret([{ ...CHAT, locked: true }]);
  expect(button('Al ve kilitle').props.accessibilityState.disabled).toBe(true);
  expect(button('Telefona al').props.accessibilityState.disabled).toBe(true);
  expect(screen.getAllByText('Uygulama kilitli, telefonda aç')).toHaveLength(2);
  await showDevret([CHAT], { ...ON, opendex: 'reconnecting' });
  expect(screen.getByText('Telefon yeniden bağlanıyor')).toBeTruthy();
  expect(button('Telefona al').props.accessibilityState.disabled).toBe(true);
});

test('an empty list says why', async () => {
  await showDevret([]);
  expect(screen.getByText(/açık telefon uygulaması yok/)).toBeTruthy();
  await act(() => usePcStore.setState({ devret: { phone: 'none', items: [] } }));
  expect(screen.getByText(/telefonu OpenDeX'e bağla/)).toBeTruthy();
  await act(() => usePcStore.setState({ devret: { phone: 'other', items: [] } }));
  expect(screen.getByText('OpenDeX başka bir telefona bağlı')).toBeTruthy();
  await connect({}, { ...ON, opendex: 'off' });
  await press('Başlat');
  expect(mockNative.request).toHaveBeenLastCalledWith('opendex.start', '{}');
});

const NOTES: PcWindow = {
  id: 'w1a', title: 'Notes', app: 'Notepad', min: false, protected: false, resizable: true, context: 'other',
};
const WHOLE: PcWindow = { ...NOTES, id: 'screen', title: '', app: '', resizable: false };

const showWindows = async (windows: PcWindow[], state: PcState = ON) => {
  await act(() => setTab('pc'));
  await connect({}, state);
  await act(() => usePcStore.setState({ windows }));
};

test('the windows of the PC are asked for when they are looked at, not on another screen', async () => {
  await connect({});
  expect(mockNative.send).not.toHaveBeenCalledWith('win.list', expect.anything());
  await showWindows([WHOLE, NOTES]);
  expect(mockNative.send).toHaveBeenCalledWith('win.list', { thumbs: true, w: expect.any(Number) });
  expect(screen.getByText('Tüm ekran')).toBeTruthy();
  expect(screen.getByText('Notes')).toBeTruthy();
  await act(() => usePcStore.setState({ windows: [WHOLE] }));
  expect(screen.getByText("PC'de açık pencere yok")).toBeTruthy();
});

test('a window is closed from its menu', async () => {
  await showWindows([WHOLE, NOTES]);
  await press('Notepad: seçenekler');
  expect(screen.queryByRole('button', { name: 'Telefona al' })).toBeNull();
  await press("PC'de kapat");
  expect(mockNative.request).toHaveBeenLastCalledWith('win.close', '{"id":"w1a"}');
  expect(usePcStore.getState().picked).toBeNull();
});

test('an app of the phone goes there from its window', async () => {
  await showWindows([WHOLE, { ...NOTES, app: 'OpenDeX', title: 'Chat', context: 'opendex' }]);
  await press('OpenDeX: seçenekler');
  mockNative.request.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'handoff_failed' }));
  await press('Telefona al');
  expect(screen.getByText('Aktarılamadı')).toBeTruthy();
  await press('Telefona al');
  expect(mockNative.request).toHaveBeenLastCalledWith('devret.move', '{"id":"w1a","to":"phone"}');
  expect(usePcStore.getState().picked).toBeNull();
});

/** A touch on the card, the layout of the glass, and the PC's answer. */
const openNotes = async (view: number, title = 'Notes, Notepad') => {
  mockNative.request.mockImplementationOnce(async (_type: string, json: string) => {
    const input = JSON.parse(json).mobile ? 'touch' : 'mouse';
    applyViewOpened({ view, w: 1080, h: 2400, context: 'other', input, resizable: true, secure: false });
    return JSON.stringify({ ok: true, data: { view } });
  });
  await press(title);
  await fireEvent(screen.getByTestId('live'), 'layout', { nativeEvent: { layout: { width: 400, height: 800 } } });
  await act(() => jest.advanceTimersByTimeAsync(100));
};

test('a touch on a window opens it, and back closes it', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  expect(mockNative.request).toHaveBeenLastCalledWith('view.open', expect.stringContaining('"id":"w1a"'));
  expect(mockNative.setMode).toHaveBeenLastCalledWith({ immersive: true, awake: true, back: true });
  expect(mockNative.send).toHaveBeenCalledWith('surface', { name: 'view' });
  // Android gives a finger outside of a view's own box to the picture below it, and no button there would feel it.
  const panels = screen.getAllByTestId('dock.panels').map((one) => StyleSheet.flatten(one.props.style));
  expect(panels.every(({ width, height }) => width > 200 && height > 200)).toBe(true);
  expect(screen.getByTestId('live').props).toMatchObject({ view: 7, input: 'mouse', enabled: true });
  expect(screen.queryByText('Desk')).toBeNull();          // all is well, so the pill leaves the picture alone

  mockNative.send.mockClear();
  await back();
  expect(screen.queryByTestId('live')).toBeNull();
  expect(mockNative.send).toHaveBeenCalledWith('view.close', { view: 7 });
  await act(() => jest.advanceTimersByTime(500));
  expect(mockNative.send).toHaveBeenCalledWith('win.list', expect.anything());
  expect(mockNative.setMode).toHaveBeenLastCalledWith({ immersive: false, awake: false, back: false });
});

test('while the buttons rest, the back gesture is kept from their line alone, and pulling it in brings them', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await fireEvent(screen.getByTestId('live'), 'firstFrame', { nativeEvent: null });
  expect(screen.queryByTestId('live.edge')).toBeNull();     // the whole edge is Android's while they are there
  await act(() => jest.advanceTimersByTimeAsync(10_000));   // the tools show themselves first
  await act(() => jest.advanceTimersByTimeAsync(3_500));
  const line = screen.getByLabelText('Düğmeleri göster');
  const { width, height } = StyleSheet.flatten(line.props.style);
  expect(width).toBeLessThanOrEqual(32);
  expect(height).toBeLessThanOrEqual(100);                  // Android gives an app 200 dp of an edge at most
  expect(screen.getByTestId('live.edge')).toBeTruthy();
  await act(() => fireGestureHandler(getByGestureTestId('live.pull'), [
    { translationX: 0 }, { translationX: -12 }, { translationX: -40 },
  ]));
  await act(() => jest.advanceTimersByTimeAsync(300));
  expect(screen.queryByTestId('live.edge')).toBeNull();
  expect(screen.queryByLabelText('Düğmeleri göster')).toBeNull();
});

test('the sign of a button that became a panel is drawn over the panel, on its way back too', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  const all: string[] = [];
  const walk = (node: ReturnType<typeof screen.toJSON> | string) => {
    if (node === null || typeof node === 'string') return;
    for (const one of [node].flat()) {
      all.push(String(one.props.testID ?? one.props.accessibilityLabel ?? ''));
      one.children?.forEach(walk);
    }
  };
  walk(screen.toJSON());
  // It lay below the panel's ground once, and showed only when that was gone: a hole in the dock for 130 ms.
  expect(all.indexOf('dock.drop')).toBeGreaterThan(-1);
  expect(all.lastIndexOf('Araçlar')).toBeGreaterThan(all.lastIndexOf('dock.drop'));
});

test('a picture ends when the user goes to another screen, and when its window is closed on the PC', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await act(() => setTab('pad'));
  expect(mockNative.send).toHaveBeenCalledWith('view.close', { view: 7 });

  await act(() => setTab('pc'));
  await openNotes(8);
  await act(() => applyViewClosed(8, 'window_gone'));
  expect(screen.queryByTestId('live')).toBeNull();
  expect(screen.getByText('Pencere kapandı')).toBeTruthy();
});

test('while the PC asks its own user something the picture is dark and says why', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await fireEvent(screen.getByTestId('live'), 'firstFrame', { nativeEvent: null });
  expect(screen.queryByTestId('old')).toBeNull();
  await connect({}, { ...ON, lock: 'secure' });
  expect(screen.getByTestId('old')).toBeTruthy();
  expect(screen.getByText("PC'de onay bekliyor")).toBeTruthy();
  expect(screen.getByTestId('live').props).toMatchObject({ view: 7, enabled: false });
});

test('the strip changes how the window is looked at, and what a finger is', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  mockNative.send.mockClear();
  await fireEvent.press(screen.getByRole('switch', { name: 'Mobil' }));
  expect(mockNative.send).toHaveBeenLastCalledWith('view.set', { view: 7, mobile: true, input: 'touch' });
  await fireEvent.press(screen.getByRole('switch', { name: 'Parmak dokunma olarak çalışsın' }));
  expect(mockNative.send).toHaveBeenLastCalledWith('view.set', { view: 7, mobile: true, input: 'mouse' });
  expect(screen.getByTestId('live').props.input).toBe('mouse');
  await press('Çevir');
  expect(mockNative.setMode).toHaveBeenLastCalledWith({ orientation: 'landscape' });
  await back();
  expect(mockNative.setMode).toHaveBeenCalledWith({ orientation: 'auto' });
});

test('the picture is enlarged on the phone with a button, and a touch on its size shows all of it', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await fireEvent(screen.getByTestId('live'), 'firstFrame', { nativeEvent: null });
  const before = screen.getByTestId('live').props.glass;
  await fireEvent.press(screen.getByRole('switch', { name: 'Büyüt' }));
  expect(screen.getByTestId('live').props.glass).toBe(before + 1);
  await fireEvent(screen.getByTestId('live'), 'padGesture', { nativeEvent: { name: 'glass_24' } });
  expect(screen.getByRole('switch', { name: 'Büyüt' })).toBeChecked();
  expect(screen.getByText('×2.4')).toBeTruthy();
  await press('Görüntünün tamamını göster');
  expect(screen.getByTestId('live').props.glass).toBe(before + 2);
  await fireEvent(screen.getByTestId('live'), 'padGesture', { nativeEvent: { name: 'glass_10' } });
  expect(screen.queryByText('×2.4')).toBeNull();
});

test('the buttons over a live picture go to the edge, and come back when they are called', async () => {
  const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await fireEvent(screen.getByTestId('live'), 'firstFrame', { nativeEvent: null });
  expect(screen.queryByRole('button', { name: 'Düğmeleri göster' })).toBeNull();
  await press('Klavye');                                              // what is open stays
  await wait(20_000);
  expect(screen.queryByRole('button', { name: 'Düğmeleri göster' })).toBeNull();
});

test('the finger in the picture sends the buttons away at once, and the size is read only for a moment', async () => {
  const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
  const gesture = (name: string) => fireEvent(screen.getByTestId('live'), 'padGesture', { nativeEvent: { name } });
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await fireEvent(screen.getByTestId('live'), 'firstFrame', { nativeEvent: null });
  await gesture('tap');
  await gesture('glass_15');
  await wait(400);
  expect(screen.getByText('×1.5')).toBeTruthy();
  await wait(2_000);
  expect(screen.queryByText('×1.5')).toBeNull();
  await press('Düğmeleri göster');
  expect(screen.getByText('×1.5')).toBeTruthy();                      // with the buttons
  await wait(400);
  expect(screen.queryByRole('button', { name: 'Düğmeleri göster' })).toBeNull();
  await wait(4_000);
  expect(screen.getByRole('button', { name: 'Düğmeleri göster' })).toBeTruthy();
  expect(screen.queryByText('×1.5')).toBeNull();
});

test('on a phone that lies nothing of the picture is under the buttons', () => {
  const lying = { width: 889, height: 400 };
  expect(onGlass(16 / 9, { x: 42, y: 0, width: lying.width - 42 - GUTTER, height: 400 }).height).toBe(400);   // and it is as large as before
});

test('the strip goes after a while and comes back when it is asked for', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await act(() => jest.advanceTimersByTimeAsync(8_100));
  expect(screen.queryByRole('button', { name: 'Çevir' })).toBeNull();
  await press('Araçlar');
  await act(() => jest.advanceTimersByTimeAsync(2_900));
  expect(screen.getByRole('button', { name: 'Çevir' })).toBeTruthy();
  await act(() => jest.advanceTimersByTimeAsync(200));
  expect(screen.queryByRole('button', { name: 'Çevir' })).toBeNull();
});

test('a browser gets buttons for its tabs, and a window without a free shape no switch for it', async () => {
  await showWindows([WHOLE, { ...NOTES, title: 'News', app: 'Browser', context: 'browser', resizable: false }]);
  await openNotes(7, 'News, Browser');
  expect(screen.queryByRole('switch', { name: 'Mobil' })).toBeNull();
  await press('Yeni sekme');
  expect(mockNative.send).toHaveBeenLastCalledWith('strip', { act: 'tab_new' });
  expect(['slides', 'browser', 'opendex', 'other'].map((context) =>
    contextButtons(context as PcWindow['context']).map(({ act: name }) => name))).toEqual([
    ['prev', 'next'], ['tab_prev', 'tab_next', 'tab_new', 'tab_close'], ['back', 'home', 'recents'], [],
  ]);
});

test('the sound is turned with two fingers also over a picture that takes touches', async () => {
  await showWindows([WHOLE, NOTES]);
  await hearLevel(40);
  await openNotes(7);
  await fireEvent.press(screen.getByRole('switch', { name: 'Mobil' }));
  expect(screen.getByTestId('live').props).toMatchObject({ input: 'touch', adjust: '' });
  await press('Ses');
  expect(screen.getByTestId('live').props).toMatchObject({ input: 'mouse', adjust: expect.stringContaining('"volume"') });
  // Both panels are there all the time, one over the other: what is open must not lie under the ground of the other.
  await act(() => jest.advanceTimersByTimeAsync(1_000));
  const isSeen = (text: string) => screen.getAllByText(text, { includeHiddenElements: true }).some((found) => {
    let at: typeof found | null = found;
    while (at && !('zIndex' in (StyleSheet.flatten(at.props.style) ?? {}))) at = at.parent;
    return StyleSheet.flatten(at!.props.style).opacity === 1;
  });
  expect([isSeen('Bitti'), isSeen('Çevir')]).toEqual([true, false]);
  await press('Bitti');
  expect(screen.getByTestId('live').props).toMatchObject({ input: 'touch', adjust: '' });
});

test('a line that broke leaves the last picture, and the next one is asked for by itself', async () => {
  await showWindows([WHOLE, NOTES]);
  await openNotes(7);
  await connect({ link: 'GRACE' }, ON);
  expect(screen.getByTestId('live').props).toMatchObject({ view: 0, enabled: false });
  mockNative.request.mockClear();
  await connect({}, ON);
  await act(() => jest.advanceTimersByTimeAsync(1_100));
  expect(mockNative.request).toHaveBeenCalledWith('view.open', expect.stringContaining('"id":"w1a"'));
});

test('behind the lock of the PC the list stays, and nothing in it can be touched', async () => {
  await showWindows([WHOLE, { ...NOTES, protected: true }]);
  expect(screen.getByText('Videosu telefonda siyah görünür')).toBeTruthy();
  mockNative.send.mockClear();
  await connect({}, { ...ON, lock: 'locked' });
  await press('Notepad: seçenekler');
  expect(usePcStore.getState().picked).toBeNull();
  await connect({}, ON);
  await act(() => jest.advanceTimersByTime(500));
  expect(mockNative.send).toHaveBeenCalledWith('win.list', expect.anything());
});

test('what was shared is followed to its end', async () => {
  const sent: Sent = {
    id: 'a'.repeat(16), name: 'film.mp4', size: 200, kind: 'file', state: 'SENDING', code: '', time: 1, sent: 84,
  };
  const now = (change: Partial<Sent>) => act(() => useFiles.setState({ items: [{ ...sent, ...change }] }));
  await now({});
  expect(screen.getByText('%42', { includeHiddenElements: true })).toBeTruthy();
  await now({ state: 'FAILED', code: 'no_space', time: 5 });
  expect(screen.getByTestId('dot.pad')).toBeTruthy();
  await act(() => setTab('devret'));
  expect(screen.queryByTestId('dot.devret')).toBeNull();
  await press('Yeniden dene');
  expect(mockNative.outbox).toHaveBeenLastCalledWith('retry', sent.id);
  await now({ state: 'FAILED', code: 'source_lost' });
  expect(screen.queryByText('Yeniden dene')).toBeNull();
  await press('Sil');
  expect(mockNative.outbox).toHaveBeenLastCalledWith('cancel', sent.id);
  await now({ state: 'DONE' });
  await fireEvent.press(screen.getByText('film.mp4'));
  expect(mockNative.request).toHaveBeenLastCalledWith('file.show', `{"file":"${sent.id}"}`);
  expect(screen.getByText("PC'de açıldı")).toBeTruthy();
});

// --- the bar ---

const Sign = () => <View />;
const TABS = [
  { tab: 'pad', name: 'tab.pad', icon: Sign }, { tab: 'pc', name: 'sheet.title', icon: Sign },
  { tab: 'devret', name: 'sheet.settings', icon: Sign },
] as const;

type Peek = Parameters<typeof TabBar>[0]['peek'];
test('fingers on the pad send the open bar back into its corner', async () => {
  await connect({});
  await act(() => useTab.setState({ isBarOpen: true }));
  const { folds } = useTab.getState();
  await fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name: 'move' } });
  expect(useTab.getState().folds).toBe(folds + 1);
  await act(() => useTab.setState({ isBarOpen: false }));
  await fireEvent(screen.getByTestId('pad'), 'padGesture', { nativeEvent: { name: 'move' } });
  expect(useTab.getState().folds).toBe(folds + 1);
});

function Bar({ compact, onChange, peek }: { compact: boolean; onChange: (tab: string) => void; peek?: Peek }) {
  return (
    <GestureHandlerRootView>
      <TabBar tabs={TABS} tab="pad" compact={compact} mirrored={false} dot="devret" onChange={onChange} peek={peek} />
    </GestureHandlerRootView>
  );
}

/** The middle of the cell with this number, in a bar that stands in the middle of the screen. */
const cell = (index: number) => initialWindowMetrics!.frame.width / 2 + (index - 1) * 84;
const slideTo = (index: number, up = 0) =>
  act(() => fireGestureHandler(getByGestureTestId('tabs.drag'), [
    { absoluteX: cell(0) },
    { absoluteX: cell(index), translationX: 84 * index, translationY: -up },
    { absoluteX: cell(index), translationX: 84 * index, translationY: -up },
  ]));

test('what a gesture calls on the UI thread may run there', () => {
  // Jest has one thread and would not notice; on a phone the app closes at the first touch of the tab bar.
  expect(settle(0.24)).toEqual({ duration: 240, dampingRatio: 1 });
  expect(settle).toHaveProperty('__workletHash');
});

test('a tab is chosen with a touch, or by sliding to it', async () => {
  const onChange = jest.fn();
  await render(<Bar compact={false} onChange={onChange} />);
  await act(() => fireGestureHandler(getByGestureTestId('tabs.touch'), [{ x: 100 }]));
  expect(onChange).toHaveBeenLastCalledWith('pc');
  await slideTo(2);
  expect(onChange).toHaveBeenLastCalledWith('devret');
  expect(onChange).toHaveBeenCalledTimes(2);
});

test('a slide is given up by going away from the bar, and a rest chooses nothing', async () => {
  const onChange = jest.fn();
  await render(<Bar compact={false} onChange={onChange} />);
  await slideTo(2, 60);
  await slideTo(0);
  expect(onChange).not.toHaveBeenCalled();
});

test('a held tab shows what is behind it, and one of that is a touch or a slide away', async () => {
  const [onChange, onPress] = [jest.fn(), jest.fn()];
  const items = ['Notes', 'Film'].map((title) => ({ key: title, title, lead: null, onPress: () => onPress(title) }));
  await render(<Bar compact={false} onChange={onChange} peek={(tab) => (tab === 'pc' ? items : null)} />);
  const hold = (index: number, ...more: object[]) => act(() => fireGestureHandler(getByGestureTestId('tabs.hold'), [
    { absoluteX: cell(index), absoluteY: 0, translationX: 0, translationY: 0 }, ...more,
  ]));
  await hold(0);
  expect(screen.queryByTestId('peek')).toBeNull();         // nothing is behind it
  await hold(1);
  await fireEvent.press(screen.getByText('Film'));
  expect(onPress).toHaveBeenLastCalledWith('Film');
  await act(() => jest.advanceTimersByTime(1_000));
  expect(screen.queryByTestId('peek')).toBeNull();
  await hold(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Kapat' }));
  await act(() => jest.advanceTimersByTime(1_000));
  expect(screen.queryByTestId('peek')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test('the round button is drawn like the bar, and coming back to where one is changes nothing', async () => {
  const onChange = jest.fn();
  await render(<Bar compact onChange={onChange} />);
  const draw = (...at: number[]) => act(() => fireGestureHandler(getByGestureTestId('tabs.drag'), [
    { absoluteX: cell(2.2) }, ...at.map((index) => ({ absoluteX: cell(index), translationY: -50 })),
  ]));
  await draw(2, 1);
  expect(onChange).toHaveBeenLastCalledWith('pc');
  await draw(1, 0);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('dot.pad')).toBeTruthy();       // folded again
});

test('which of the things over the bar is under the finger', () => {
  expect([-5, 0, 57, 58, 200].map((above) => itemAt(above, 3))).toEqual([-1, 0, 0, 1, -1]);
});

test('the small one opens for a moment', async () => {
  const onChange = jest.fn();
  await render(<Bar compact onChange={onChange} />);
  expect(screen.getByTestId('dot.pad')).toBeTruthy();       // there is only this one to carry the news
  await act(() => fireGestureHandler(getByGestureTestId('tabs.touch'), [{ x: 20 }]));
  expect(screen.queryByTestId('dot.pad')).toBeNull();
  expect(screen.getByTestId('dot.devret')).toBeTruthy();
  await act(() => jest.advanceTimersByTime(4_000));
  expect(screen.getByTestId('dot.pad')).toBeTruthy();
  await act(() => fireGestureHandler(getByGestureTestId('tabs.touch'), [{ x: 20 }]));
  await act(foldBar);
  expect(screen.getByTestId('dot.pad')).toBeTruthy();       // at once, and not after four seconds
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent(screen.getByRole('tab', { name: 'Durum' }), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(onChange).toHaveBeenCalledWith('pc');
});

test('a sheet is drawn down by its head wherever its rows stand, and by the rows only from their beginning', async () => {
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Hareketler'));
  await fireEvent(screen.getByTestId('sheet'), 'layout', { nativeEvent: { layout: { height: 500, width: 390, x: 0, y: 0 } } });
  await act(() => jest.advanceTimersByTime(2_000));
  await act(() => fireGestureHandler(getByGestureTestId('Hareketler.head'), [{ translationY: 0 }, { translationY: -900 }, { translationY: -900 }]));
  await act(() => jest.advanceTimersByTime(2_000));
  await fireEvent.scroll(screen.getByTestId('sheet.list'), { nativeEvent: { contentOffset: { y: 300, x: 0 } } });
  const draw = (by: string) => act(() => fireGestureHandler(getByGestureTestId(by), [
    { translationY: 0 }, { translationY: 200 }, { translationY: 900 }, { translationY: 900, velocityY: 3_000 }]));
  await draw('Hareketler.rows');
  expect(screen.getByText('Dört parmakla dokun')).toBeTruthy();
  await draw('Hareketler.head');
  expect(screen.queryByText('Dört parmakla dokun')).toBeNull();
});

// --- learning a gesture ---

async function openGestures() {
  hydrateTips();
  await connect({});
  await fireEvent.press(screen.getByText('Desk'));
  await fireEvent.press(screen.getByText('Hareketler'));
}
const practise = (name: string) => fireEvent(screen.getByTestId('practice'), 'padGesture', { nativeEvent: { name } });

test('a gesture is tried where the PC hears nothing, and is ticked off for good', async () => {
  await openGestures();
  const row = () => screen.getByRole('button', { name: /^Üç parmağı aşağı kaydır/, includeHiddenElements: true });
  expect(row().props.accessibilityValue.text).toBe('Henüz denemedin');
  await fireEvent.press(row());
  expect(screen.getByTestId('practice').props).toMatchObject({ enabled: true, practice: true });
  await practise('tap3');
  await act(() => jest.advanceTimersByTime(1_000));
  expect(screen.getByText(/Üç parmakla dokun\. Bir daha/)).toBeTruthy();
  await practise('swipe3_down');
  expect(screen.getByText('Oldu, öğrendin')).toBeTruthy();
  expect(JSON.parse(mockStored.get('counts.v1')!).swipe3_down).toBe(1);
  await press('Sıradaki');
  expect(screen.getByRole('header', { name: 'Üç parmağı yana kaydır' })).toBeTruthy();
  await back();
  expect(screen.queryByTestId('lesson')).toBeNull();
  expect(row().props.accessibilityValue.text).toBe('Denedin');
});

test('every lesson can be shown and left', async () => {
  await openGestures();
  await press('Sıradakini öğren');
  const seen = new Set<string>();
  for (let lesson = 0; lesson < LESSONS.length; lesson++) {
    seen.add(within(screen.getByTestId('lesson')).getByRole('header').props.children);
    await press('Geç');
  }
  expect(seen.size).toBe(new Set(LESSONS.map(({ name }) => name)).size);
  await fireEvent.press(within(screen.getByTestId('lesson')).getByRole('button', { name: 'Kapat' }));
  expect(screen.queryByTestId('lesson')).toBeNull();
});
