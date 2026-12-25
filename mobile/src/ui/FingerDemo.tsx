import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming, type SharedValue,
} from 'react-native-reanimated';
import type { Demo } from '../lib/gestures';
import { size, useTheme } from '../theme';

const SIDE = 64;
const DOT = 14;
const WAY_MS = 700;
const TOUCH_MS = 120;

/** A small pad on which the gesture is made once whenever `turn` counts up. At rest it shows where the fingers land. */
export function FingerDemo({ demo, turn }: { demo: Demo; turn: number }) {
  const theme = useTheme();
  const way = useSharedValue(0);       // 0 to 1, from landing to lifting
  const pressure = useSharedValue(0);  // 1 while the fingers touch
  useEffect(() => {
    if (turn === 0) return;
    const wait = demo.tapFirst ? 4 * TOUCH_MS : TOUCH_MS;
    const touch = { duration: TOUCH_MS };
    way.value = 0;
    way.value = withDelay(wait, withTiming(1, { duration: WAY_MS, easing: Easing.inOut(Easing.quad) }, () => {
      way.value = withDelay(TOUCH_MS, withTiming(0, { duration: 0 }));
    }));
    const once = withSequence(withTiming(1, touch), withDelay(WAY_MS, withTiming(0, touch)));
    pressure.value = demo.tapFirst
      ? withSequence(withTiming(1, touch), withTiming(0, touch), withDelay(TOUCH_MS, once)) : once;
  }, [turn, demo, way, pressure]);
  return (
    <View importantForAccessibility="no-hide-descendants" style={[styles.pad, { borderColor: theme.line }]}>
      {demo.fingers.map((finger, index) => <Dot key={index} finger={finger} way={way} pressure={pressure} />)}
    </View>
  );
}

type DotProps = { finger: Demo['fingers'][number]; way: SharedValue<number>; pressure: SharedValue<number> };

function Dot({ finger: [from, to], way, pressure }: DotProps) {
  const theme = useTheme();
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + 0.65 * pressure.value,
    transform: [
      { translateX: ((from[0] + (to[0] - from[0]) * way.value) / 100) * SIDE - DOT / 2 },
      { translateY: ((from[1] + (to[1] - from[1]) * way.value) / 100) * SIDE - DOT / 2 },
      { scale: 1.3 - 0.3 * pressure.value },
    ],
  }));
  return <Animated.View style={[styles.dot, { backgroundColor: theme.text }, style]} />;
}

const styles = StyleSheet.create({
  pad: { width: SIDE, height: SIDE, borderWidth: 1, borderRadius: size.inner, overflow: 'hidden' },
  dot: { position: 'absolute', width: DOT, height: DOT, borderRadius: DOT / 2 },
});
