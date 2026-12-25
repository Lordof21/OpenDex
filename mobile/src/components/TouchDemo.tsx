import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedProps, useDerivedValue, useSharedValue, withRepeat, withTiming, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import type { Demo } from '../lib/gestures';
import { colors, size } from '../theme';

const ROUND_MS = 2_800;
const TOUCH_MS = 130;
const WAY_MS = 850;

export type Clock = Readonly<{
  /** 0 to 1: the way of the fingers, and back while they are in the air. */
  way: SharedValue<number>;
  /** 1 while they touch. */
  pressure: SharedValue<number>;
  /** The same for a finger that lands before the others. */
  holds: SharedValue<number>;
  /** 0 to 1: what comes of it. Stays a moment, and then begins anew. */
  effect: SharedValue<number>;
}>;

const ramp = (now: number, from: number, long: number) => {
  'worklet';
  return Math.min(1, Math.max(0, (now - from) / long));
};

/** One clock for the fingers and for what happens on the screen, so the two always belong together. */
export function useDemoClock(demo: Demo): Clock {
  const round = useSharedValue(0);
  useEffect(() => {
    round.value = 0;
    round.value = withRepeat(withTiming(1, { duration: ROUND_MS, easing: Easing.linear }), -1);
    return () => cancelAnimation(round);
  }, [demo, round]);
  const { tapFirst = false } = demo;
  const isStill = demo.fingers.every(([from, to]) => from[0] === to[0] && from[1] === to[1]);
  const lands = tapFirst || demo.holdsFirst ? 700 : 350;
  const lifts = lands + TOUCH_MS + (isStill ? 120 : WAY_MS + 200);
  const there = useDerivedValue(() => {
    const part = ramp(round.value * ROUND_MS, lands + TOUCH_MS, WAY_MS);
    return part * part * (3 - 2 * part);
  });
  const way = useDerivedValue(() => there.value - ramp(round.value * ROUND_MS, lifts + 250, 350));
  const pressure = useDerivedValue(() => {
    const now = round.value * ROUND_MS;
    const once = ramp(now, lands, TOUCH_MS) - ramp(now, lifts, TOUCH_MS);
    return tapFirst ? once + ramp(now, 200, TOUCH_MS) - ramp(now, 400, TOUCH_MS) : once;
  });
  const holds = useDerivedValue(() => ramp(round.value * ROUND_MS, 100, TOUCH_MS) - ramp(round.value * ROUND_MS, lifts, TOUCH_MS));
  const effect = useDerivedValue(() => {
    const now = round.value * ROUND_MS;
    return (isStill ? ramp(now, lands + TOUCH_MS, 220) : there.value) * (1 - ramp(now, ROUND_MS - 300, 250));
  });
  return { way, pressure, holds, effect };
}

/** The phone's glass with a dot for every finger and the way that it leaves behind, over and over. */
export function TouchDemo({ demo: { fingers, holdsFirst = false }, clock, side }: { demo: Demo; clock: Clock; side: number }) {
  return (
    <View importantForAccessibility="no-hide-descendants" style={[styles.phone, { width: side, height: side }]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        {/* All the ways first: none may lie over another finger's dot. */}
        {[Trail, Dot].map((Part, layer) => fingers.map((finger, index) => (
          <Part key={`${layer}${index}`} finger={finger} way={clock.way} pressure={holdsFirst && index === 0 ? clock.holds : clock.pressure} />
        )))}
      </Svg>
    </View>
  );
}

const APath = Animated.createAnimatedComponent(Path);
const ACircle = Animated.createAnimatedComponent(Circle);

type FingerProps = { finger: Demo['fingers'][number]; way: SharedValue<number>; pressure: SharedValue<number> };

function Trail({ finger: [from, to], way, pressure }: FingerProps) {
  const props = useAnimatedProps(() => ({
    d: `M${from[0]} ${from[1]} L${from[0] + (to[0] - from[0]) * way.value + 0.01} ${from[1] + (to[1] - from[1]) * way.value}`,
    opacity: 0.3 * pressure.value,
  }));
  return <APath animatedProps={props} stroke={colors.pad.connected} strokeWidth={22} strokeLinecap="round" />;
}

/** Pale while the finger is in the air. */
function Dot({ finger: [from, to], way, pressure }: FingerProps) {
  const props = useAnimatedProps(() => ({
    cx: from[0] + (to[0] - from[0]) * way.value,
    cy: from[1] + (to[1] - from[1]) * way.value,
    r: 8.5 - 1.5 * pressure.value,
    opacity: 0.25 + 0.75 * pressure.value,
  }));
  return <ACircle animatedProps={props} fill={colors.pad.text} />;
}

const styles = StyleSheet.create({
  phone: { borderRadius: size.card, borderWidth: 1, borderColor: colors.pad.line, backgroundColor: colors.pad.background, overflow: 'hidden' },
});
