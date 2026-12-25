import { useEffect } from 'react';
import { BackHandler, PixelRatio, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { reasonText } from '../lib/statusModel';
import ScreenView from '../native/ScreenViewNativeComponent';
import { closeLens, openLens, useLens } from '../state/view';
import { colors, size } from '../theme';
import { Txt } from '../ui/Txt';
import { useMillimetres } from './AdjustBlock';

const SIDE_MM = 56;
const BELOW_PILL = 48;

function useSide() {
  const { across, down } = useMillimetres();
  return { width: across(SIDE_MM), height: down(SIDE_MM) };
}

/** What the pad says of a finger that rests opens and closes the lens. */
export function useLensGesture(isUsable: boolean) {
  const { width, height } = useSide();
  useEffect(() => (isUsable ? closeLens : undefined), [isUsable]);
  return (name: string) => {
    if (name === 'lens_start') {
      void openLens(PixelRatio.getPixelSizeForLayoutSize(width), PixelRatio.getPixelSizeForLayoutSize(height));
    } else if (name === 'lens_end') {
      closeLens();
    }
  };
}

/** What the pointer is on, large, and high up, where the finger does not cover it. */
export function Lens() {
  const { isHeld, view, refused } = useLens();
  const side = useSide();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (!isHeld) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeLens();
      return true;
    });
    return () => back.remove();
  }, [isHeld]);
  if (!isHeld) return null;
  return (
    // The finger that opened it is the pad's, and so is every other one.
    <View pointerEvents="none" style={[styles.lens, side, { top: top + BELOW_PILL }]}>
      {view !== 0 && <ScreenView testID="lens" view={view} follow style={StyleSheet.absoluteFill} />}
      <View style={styles.corners} />
      <View style={[StyleSheet.absoluteFill, styles.border]} />
      {refused && <Txt onPad role="second" tone="muted" accessibilityLiveRegion="polite">{reasonText(refused)}</Txt>}
    </View>
  );
}

const styles = StyleSheet.create({
  lens: { position: 'absolute', alignSelf: 'center', alignItems: 'center', justifyContent: 'center', padding: size.space[3] },
  // The live picture lies behind the window and has no round corners, so the pad's black covers them.
  corners: {
    position: 'absolute', top: -size.card, bottom: -size.card, left: -size.card, right: -size.card,
    borderWidth: size.card, borderRadius: 2 * size.card, borderColor: colors.pad.background,
  },
  border: { borderWidth: 1, borderRadius: size.card, borderColor: colors.pad.line },
});
