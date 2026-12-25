import { initialWindowMetrics, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Size } from './fit';

/**
 * The app's window in dp. React Native's `useWindowDimensions` keeps the upright size when the phone is turned (seen with 0.88
 * on HyperOS); this one is measured together with the insets, so the two never belong to different directions.
 */
export function useWindowSize(): Size {
  const { width, height } = useSafeAreaFrame();
  return { width, height };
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
