import { renderHook } from '@testing-library/react-native';
import { useLowerRoom } from '../src/lib/window';

const mockGlass = { frame: { width: 400, height: 890 }, bottom: 0 };
jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: { insets: { bottom: 20 } },
  useSafeAreaFrame: () => mockGlass.frame,
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: mockGlass.bottom }),
}));

const roomWith = async (width: number, height: number, bottom: number) => {
  Object.assign(mockGlass, { frame: { width, height }, bottom });
  return (await renderHook(() => useLowerRoom())).result.current;
};

test("the lower bar's room stays while the bar is hidden", async () => {
  expect(await roomWith(400, 890, 0)).toBe(20);       // the app has begun on the pad
  expect(await roomWith(890, 400, 0)).toBe(20);       // turned there, and never seen this way
  expect(await roomWith(890, 400, 16)).toBe(16);
  expect(await roomWith(890, 400, 0)).toBe(16);
  expect(await roomWith(400, 890, 48)).toBe(48);      // the user has gone over to three buttons
  expect(await roomWith(400, 890, 0)).toBe(48);
});
