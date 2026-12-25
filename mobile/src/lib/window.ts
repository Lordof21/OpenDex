import { useSafeAreaFrame } from 'react-native-safe-area-context';
import type { Size } from './fit';

/**
 * The app's window in dp. React Native's `useWindowDimensions` keeps the upright size when the phone is turned (seen with 0.88
 * on HyperOS); this one is measured together with the insets, so the two never belong to different directions.
 */
export function useWindowSize(): Size {
  const { width, height } = useSafeAreaFrame();
  return { width, height };
}
