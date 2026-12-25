import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useDarkness, wordsDarkness } from '../lib/shade';
import { colors, useTheme, type Palette } from '../theme';
import type { Icon } from './Button';

/** A drawing cannot change its colour from frame to frame, so there are two of them, and one fades into the other. */
export function ShadedIcon({ icon: Sign, size, tone = 'text' }: { icon: Icon; size: number; tone?: keyof Palette }) {
  const theme = useTheme();
  const dark = useDarkness();
  const onPage = useAnimatedStyle(() => ({ opacity: 1 - wordsDarkness(dark.value) }));
  const onPad = useAnimatedStyle(() => ({ opacity: wordsDarkness(dark.value) }));
  return (
    <View>
      <Animated.View style={onPage}><Sign size={size} color={theme[tone]} /></Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, onPad]}><Sign size={size} color={colors.pad[tone]} /></Animated.View>
    </View>
  );
}
