import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { onGlass, type Place } from '../lib/fit';
import { useView } from '../state/view';
import { colors } from '../theme';

const GROW_MS = 260;

/**
 * The card's still picture on its way: it grows into the live one, waits there until that has its first frame, and goes
 * back into the list at the end. What is behind it turns black meanwhile. `area`: where the live picture will be.
 */
export function Poster({ area }: { area: Place }) {
  const isOpen = useView(({ window }) => window !== null);
  const poster = useView((view) => view.poster);
  const isLive = useView((view) => view.hasFrame);
  const [isAway, setAway] = useState(true);
  const grown = useSharedValue(0);

  useEffect(() => {
    if (isOpen) setAway(false);
    grown.value = withTiming(isOpen ? 1 : 0, { duration: GROW_MS }, (isDone) => {
      'worklet';
      if (isDone && !isOpen) scheduleOnRN(setAway, true);
    });
  }, [isOpen, grown]);

  const from = poster?.from ?? area;
  const to = onGlass(from.width / from.height, area);
  const behind = useAnimatedStyle(() => ({ opacity: grown.value }));
  const flight = useAnimatedStyle(() => {
    const left = 1 - grown.value;
    return {
      transform: [
        { translateX: (from.x - to.x) * left }, { translateY: (from.y - to.y) * left },
        { scale: 1 + (from.width / to.width - 1) * left },
      ],
    };
  });
  if (isLive || isAway && !isOpen) return null;
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.black, behind]} />
      {poster && (
        <Animated.View style={[styles.flight, { left: to.x, top: to.y, width: to.width, height: to.height }, flight]}>
          <Image source={{ uri: `file://${poster.path}` }} style={styles.whole} />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  black: { backgroundColor: colors.pad.background },
  flight: { position: 'absolute', transformOrigin: 'top left' },
  whole: { width: '100%', height: '100%' },
});
