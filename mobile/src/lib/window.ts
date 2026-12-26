import type { LayoutChangeEvent } from 'react-native';
import { create } from 'zustand';
import { initialWindowMetrics, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Size } from './fit';

/**
 * The app's window in dp. React Native's `useWindowDimensions` keeps the upright size when the phone is turned (seen with 0.88
 * on HyperOS), and the frame of the safe area stays as it was when only the density changes, as it does in a window on the PC.
 * So this is the layout's own word: the size of the outermost view.
 */
export function useWindowSize(): Size {
  const { width, height } = useSafeAreaFrame();
  return useOutermost((outermost) => outermost.size) ?? { width, height };
}

const useOutermost = create<{ size: Size | null }>(() => ({ size: null }));

/** For the outermost view. */
export function noteWindow({ nativeEvent: { layout: { width, height } } }: LayoutChangeEvent): void {
  const { size } = useOutermost.getState();
  if (width > 0 && height > 0 && (size?.width !== width || size.height !== height)) {
    useOutermost.setState({ size: { width, height } });
  }
}

/** What Android's lower bar took when it was last there, for each direction of the phone. */
const lower = { upright: initialWindowMetrics?.insets.bottom ?? 0, lying: 0 };

/**
 * The room of Android's lower bar, also while it is hidden. The pad and a live picture hide it, and what stands in the
 * lower corner must not move when the user goes there and back.
 */
export function useLowerRoom(): number {
  const { width, height } = useSafeAreaFrame();
  const { bottom } = useSafeAreaInsets();
  const way = height >= width ? 'upright' : 'lying';
  if (bottom > 0) lower[way] = bottom;
  return lower[way] || lower.upright;
}
