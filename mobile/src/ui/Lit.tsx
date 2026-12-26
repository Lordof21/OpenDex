import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

/** What stands on a ground that fills up: `off` before, `on` after, and between them as far as `lit` is. Both are drawn once. */
export function Lit({ lit, off, on }: { lit: SharedValue<number>; off: ReactNode; on: ReactNode }) {
  const before = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, Math.max(0, lit.value)) }));
  const after = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, lit.value)) }));
  return (
    <View>
      <Animated.View style={before}>{off}</Animated.View>
      <Animated.View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.over, after]}>{on}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({ over: { alignItems: 'center' } });
