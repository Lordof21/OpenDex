import { StyleSheet, View } from 'react-native';
import type { Demo } from '../lib/gestures';
import { size, useTheme } from '../theme';

const SIDE = 48;
const DOT = 10;

/** A small pad with the places where the fingers land, and from there the way that they go. */
export function FingerDemo({ demo }: { demo: Demo }) {
  const theme = useTheme();
  return (
    <View importantForAccessibility="no-hide-descendants" style={[styles.pad, { borderColor: theme.line }]}>
      {demo.fingers.map(([from, to], index) => {
        const way = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const turn = Math.atan2(to[1] - from[1], to[0] - from[0]);
        const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const;
        return (
          <View key={index} style={StyleSheet.absoluteFill}>
            <View style={[styles.way, {
              backgroundColor: theme.muted, width: at(way), left: at(middle[0] - way / 2), top: at(middle[1]) - 1,
              transform: [{ rotate: `${turn}rad` }],
            }]} />
            <View style={[styles.dot, { backgroundColor: theme.text, left: at(from[0]) - DOT / 2, top: at(from[1]) - DOT / 2 }]} />
          </View>
        );
      })}
    </View>
  );
}

const at = (part: number) => (part / 100) * SIDE;

const styles = StyleSheet.create({
  pad: { width: SIDE, height: SIDE, borderWidth: 1, borderRadius: size.inner, overflow: 'hidden' },
  way: { position: 'absolute', height: 2, borderRadius: 1, opacity: 0.6 },
  dot: { position: 'absolute', width: DOT, height: DOT, borderRadius: DOT / 2 },
});
