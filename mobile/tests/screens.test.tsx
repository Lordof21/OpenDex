import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { LinkInfo, PcState } from '../src/protocol';

jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: { getItemSync: () => null, setItemSync: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../src/native/NativeOpenDex', () => ({
  __esModule: true,
  default: {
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

import App from '../src/App';
import { useLink } from '../src/state/link';
import { useSettings } from '../src/state/settings';

const PC = { id: '0123456789abcdef', name: 'Desk', version: '0.9.5', endpoint: '' };
const STATE = { control: 'on', lock: 'open', scroll_natural: false } as PcState;

const connect = (link: Partial<LinkInfo>, state: PcState | null = STATE) =>
  act(() => useLink.setState({ link: 'CONNECTED', pc: PC, state, ...link }));

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });      // worklets reach React by it
  useLink.setState({ link: 'IDLE', pc: null, state: null });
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
  expect(screen.getByText('OpenDeX')).toBeTruthy();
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
