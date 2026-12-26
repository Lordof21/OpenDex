import { interpolateColor, makeMutable, useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { colors, useTheme, type Palette } from '../theme';

/** Which screen is in front, as a number that may lie between two of them. Everything that goes along with a slide reads it. */
export const page = makeMutable(0);
/** 1 while a live picture covers the page: black like the pad. */
export const covered = makeMutable(0);

/** 1 while the tabs are a bar, 0 while they are one round button; what stands on that button draws back into the bar. */
export const bar = makeMutable(0);

/** From 1 on the black pad, which is the first screen, to 0 on a page. */
export function darkness(at: number, cover: number): number {
  'worklet';
  const pad = 1 - Math.min(1, Math.max(0, at));
  return 1 - (1 - pad) * (1 - cover);
}

export const useDarkness = (): SharedValue<number> => useDerivedValue(() => darkness(page.value, covered.value));

/** Words and drawings change in the middle of the slide and quickly: half way they would be as grey as what they stand on. */
export function wordsDarkness(dark: number): number {
  'worklet';
  return Math.min(1, Math.max(0, (dark - 0.42) / 0.16));
}

/** `isQuick`: as words change; for what would be lost in the grey half way. A colour between that of the pad and that of a page, frame by frame, and never a jump when the slide is over. */
export function useShaded(what: 'color' | 'backgroundColor', paint: keyof Palette, isQuick = what === 'color') {
  const light = useTheme()[paint];
  const dark = colors.pad[paint];
  return useAnimatedStyle(() => {
    const at = darkness(page.value, covered.value);
    return { [what]: interpolateColor(isQuick ? wordsDarkness(at) : at, [0, 1], [light, dark]) };
  }, [light, dark, what]);
}
