import Pointer from 'lucide-react-native/icons/mouse-pointer-2';
import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { SceneName } from '../lib/gestures';
import { colors, size, type Palette } from '../theme';

/** How something stands, in hundredths of the screen's width: moved, enlarged and how much it is seen. */
type Pose = Readonly<{ x?: number; y?: number; s?: number; o?: number }>;
type Part = Readonly<{
  at: readonly [x: number, y: number, w: number, h: number];
  fill?: keyof Palette;
  round?: number;
  line?: boolean;
  isPointer?: boolean;
  /** Before, on the way and after. One that never changes has none. */
  poses?: readonly Pose[];
  clips?: boolean;
  parts?: readonly Part[];
}>;

const HIGH = 62;

const box = (x: number, y: number, w: number, h: number, fill: keyof Palette, more: Omit<Part, 'at' | 'fill'> = {}): Part =>
  ({ at: [x, y, w, h], fill, round: 2, ...more });
const pointer = (x: number, y: number, ...poses: Pose[]): Part => ({ at: [x, y, 12, 12], isPointer: true, poses });
const lines = (count: number, width: number): Part[] => Array.from({ length: count }, (_, row) =>
  box(5, 6 + row * 9, row % 3 === 2 ? width * 0.55 : width - 10, 3, row % 4 === 0 ? 'text' : 'muted', { round: 1.5 }));
const win = (x: number, y: number, w: number, h: number, more: Omit<Part, 'at' | 'fill'> = {}): Part =>
  box(x, y, w, h, 'secondary', { round: 3, line: true, clips: true, parts: lines(Math.floor((h - 4) / 9), w), ...more });
const picture = (x: number, y: number, w: number, h: number, more: Omit<Part, 'at' | 'fill'> = {}): Part =>
  box(x, y, w, h, 'secondary', {
    round: 3, line: true, clips: true, ...more,
    parts: [box(w * 0.62, h * 0.16, h * 0.24, h * 0.24, 'warning', { round: h }), box(w * 0.1, h * 0.55, w * 0.55, h, 'connected', { round: 6 }),
      box(w * 0.45, h * 0.68, w * 0.7, h, 'muted', { round: 6 })],
  });
const icons = (x: number, y: number, across: number, down: number): Part[] => Array.from({ length: across * down }, (_, place) =>
  box(x + (place % across) * 14, y + Math.floor(place / across) * 14, 9, 9, place % 3 === 0 ? 'connected' : 'muted', { round: 2.5 }));
const video = (...poses: Pose[]): Part[] => [
  picture(10, 6, 80, 40),
  box(10, 51, 80, 4, 'secondary', { round: 2, clips: true, parts: [box(-80, 0, 80, 4, 'connected', { poses })] }),
];
const bar = (...poses: Pose[]): Part[] => [
  ...lines(4, 100),
  box(17, 47, 66, 12, 'secondary', { round: 6, parts: [
    box(2, 2, 20, 8, 'text', { round: 4, poses }), ...[0, 1, 2].map((tab) => box(9 + tab * 21, 4.5, 6, 3, 'muted', { round: 1.5 })),
  ] }),
];

const GONE: Pose = { o: 0 };
const HERE: Pose = { o: 1 };

/** What the gesture does, as a small picture of a screen. */
const SCENES: Record<SceneName, readonly Part[]> = {
  move: [win(8, 6, 52, 40), pointer(20, 42, {}, { x: 54, y: -26 })],
  click: [win(14, 8, 72, 46), box(34, 28, 32, 13, 'muted', { round: 4 }), box(34, 28, 32, 13, 'connected', { round: 4, poses: [GONE, HERE] }),
    pointer(50, 34, {}, {})],
  drag: [box(62, 14, 28, 32, 'secondary', { round: 4, line: true }), box(12, 21, 16, 19, 'connected', { round: 3, poses: [{}, { x: 56 }] }),
    pointer(20, 32, {}, { x: 56 })],
  scroll: [box(14, 5, 72, 52, 'secondary', { round: 3, line: true, clips: true, parts: [
    box(0, -36, 72, 100, 'secondary', { parts: lines(11, 72), poses: [{}, { y: 34 }] }),
  ] })],
  zoom: [box(14, 5, 72, 52, 'secondary', { round: 3, line: true, clips: true, parts: [picture(0, 0, 72, 52, { poses: [{}, { s: 2.1 }] })] })],
  menu: [win(8, 6, 84, 50), box(46, 24, 34, 28, 'group', { round: 3, line: true, parts: lines(3, 34), poses: [{ o: 0, s: 0.8 }, { o: 1, s: 1 }] }),
    pointer(40, 18, {}, {})],
  tab: [box(8, 6, 26, 8, 'secondary', { round: 2.5 }), box(37, 6, 26, 8, 'connected', { round: 2.5, poses: [{ o: 0, x: -12 }, { o: 1, x: 0 }] }),
    win(8, 15, 84, 42), pointer(34, 28, {}, {})],
  overview: [win(10, 8, 56, 40, { poses: [{}, { x: -13, y: -8, s: 0.5 }] }), win(22, 12, 56, 40, { poses: [{}, { x: 18, y: -12, s: 0.5 }] }),
    win(32, 16, 56, 40, { poses: [{}, { x: -10, y: 8, s: 0.5 }] })],
  desktop: [...icons(8, 8, 2, 3), win(26, 8, 54, 36, { poses: [{}, { y: 60, o: 0 }] }), win(38, 18, 52, 36, { poses: [{}, { y: 60, o: 0 }] })],
  switcher: [box(5, 14, 90, 34, 'group', { round: 5, line: true }), box(8, 17, 26, 28, 'text', { round: 4, poses: [{}, { x: 58 }] }),
    ...[0, 1, 2].map((place) => win(10 + place * 29, 19, 22, 24))],
  desks: [win(12, 8, 76, 46, { poses: [{}, { x: -100 }] }), picture(12, 8, 76, 46, { poses: [{ x: 100 }, { x: 0 }] })],
  apps: [win(6, 5, 60, 40), box(18, 8, 64, 48, 'group', { round: 4, line: true, parts: icons(6, 5, 4, 3), poses: [{ y: 58, o: 0 }, { y: 0, o: 1 }] })],
  back: [win(14, 5, 72, 52), picture(14, 5, 72, 52, { poses: [{}, { x: 90, o: 0 }] })],
  shrink: [...icons(6, 8, 1, 3), picture(8, 4, 84, 54, { poses: [{}, { x: 26, y: 16, s: 0.34 }] })],
  volume: [box(43, 6, 14, 50, 'secondary', { round: 7, clips: true, parts: [box(0, 0, 14, 50, 'connected', { poses: [{ y: 32 }, { y: 10 }] })] })],
  video: video({ x: 20 }, { x: 62 }),
  cancel: video({ x: 34 }, { x: 60 }, { x: 34 }),
  sources: [box(16, 6, 68, 50, 'group', { round: 5, line: true, parts: [
    box(3, 3, 62, 13, 'text', { round: 4, poses: [{}, { y: 15.5 }] }),
    ...[0, 1, 2].map((row) => box(8, 8 + row * 15.5, 34, 3, 'muted', { round: 1.5 })),
  ] })],
  closes: [win(8, 6, 84, 50), box(50, 36, 38, 17, 'text', { round: 8, poses: [{ o: 1, s: 1 }, { o: 0, s: 0.6 }] })],
  glass: [{ at: [0, 0, 100, HIGH], poses: [{}, { s: 2.2 }], parts: [...icons(5, 7, 1, 3), win(22, 6, 46, 34), picture(48, 24, 44, 32)] }],
  slide: bar({}, { x: 42 }),
  stay: bar({}, { x: 21 }, {}),
  peek: [...bar({}, {}), box(17, 14, 44, 31, 'group', { round: 4, line: true, poses: [{ o: 0, y: 12 }, { o: 1, y: 0 }], parts: lines(3, 44) })],
};

/** The screen on which the gesture works, in step with the fingers. `effect` runs from 0 to 1. */
export function LessonScene({ name, effect, width, isReversed = false }: {
  name: SceneName; effect: SharedValue<number>; width: number;
  /** The user has the pages scroll the other way. */
  isReversed?: boolean;
}) {
  const unit = width / 100;
  return (
    <View importantForAccessibility="no-hide-descendants"
      style={[styles.screen, { width, height: HIGH * unit }, isReversed && name === 'scroll' && styles.reversed]}>
      {SCENES[name].map((part, index) => <Piece key={index} part={part} unit={unit} effect={effect} />)}
    </View>
  );
}

function Piece({ part, unit, effect }: { part: Part; unit: number; effect: SharedValue<number> }) {
  const { at: [x, y, w, h], fill, round = 0, line, isPointer, poses, clips, parts } = part;
  const place = {
    position: 'absolute' as const, left: x * unit, top: y * unit, width: w * unit, height: h * unit, borderRadius: round * unit,
    ...(fill && { backgroundColor: colors.pad[fill] }), ...(line && { borderWidth: 1, borderColor: colors.pad.line }),
    ...(clips && { overflow: 'hidden' as const }),
  };
  const inside = (
    <>
      {isPointer && <Pointer size={w * unit} color={colors.pad.background} fill={colors.pad.text} />}
      {parts?.map((one, index) => <Piece key={index} part={one} unit={unit} effect={effect} />)}
    </>
  );
  return poses ? <Moving place={place} poses={poses} unit={unit} effect={effect}>{inside}</Moving> : <View style={place}>{inside}</View>;
}

function Moving({ place, poses, unit, effect, children }: {
  place: object; poses: readonly Pose[]; unit: number; effect: SharedValue<number>; children: React.ReactNode;
}) {
  const steps = poses.map((_, index) => index / (poses.length - 1));
  const xs = poses.map((pose) => (pose.x ?? 0) * unit);
  const ys = poses.map((pose) => (pose.y ?? 0) * unit);
  const scales = poses.map((pose) => pose.s ?? 1);
  const seen = poses.map((pose) => pose.o ?? 1);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(effect.value, steps, seen),
    transform: [
      { translateX: interpolate(effect.value, steps, xs) }, { translateY: interpolate(effect.value, steps, ys) },
      { scale: interpolate(effect.value, steps, scales) },
    ],
  }));
  return <Animated.View style={[place, style]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  screen: { borderRadius: size.inner, borderWidth: 1, borderColor: colors.pad.line, backgroundColor: colors.pad.sheet, overflow: 'hidden' },
  reversed: { transform: [{ scaleY: -1 }] },
});
