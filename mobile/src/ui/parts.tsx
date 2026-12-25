import Next from 'lucide-react-native/icons/chevron-right';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { pill, settle, size, useTheme } from '../theme';
import type { Icon } from './Button';
import { Txt } from './Txt';

type RowProps = {
  title: string;
  under?: string;
  icon?: Icon;
  /** In place of the icon. */
  lead?: ReactNode;
  /** At the end of the row, or below it when the letters are large. */
  children?: ReactNode;
  onPress?: () => void;
  /** In a list of which one is in use. */
  isChosen?: boolean;
  /** Leads to another page. */
  opens?: boolean;
};

export function Row({ title, under, icon: Sign, lead, children, onPress, isChosen, opens }: RowProps) {
  const theme = useTheme();
  const words = (
    <>
      {lead ?? (Sign && (
        <View style={[styles.tile, { backgroundColor: theme.secondary }]}><Sign size={20} color={theme.text} /></View>
      ))}
      <View style={styles.text}>
        <Txt style={isChosen && styles.chosen}>{title}</Txt>
        {under && <Txt role="second" tone="muted">{under}</Txt>}
      </View>
      {opens && <Next size={20} color={theme.muted} />}
    </>
  );
  return (
    <View style={styles.row}>
      {onPress ? (
        <Pressable accessibilityRole={isChosen === undefined ? 'button' : 'radio'} onPress={onPress}
          accessibilityState={isChosen === undefined ? undefined : { checked: isChosen }}
          style={({ pressed }) => [styles.press, { opacity: pressed ? 0.6 : 1 }]}>
          {words}
        </Pressable>
      ) : <View style={styles.press}>{words}</View>}
      {children}
    </View>
  );
}

/** Rows that belong together, on one ground. */
export function Group({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.group, { backgroundColor: theme.group }]}>{children}</View>;
}

/** Above a group. */
export function Heading({ children }: { children: string }) {
  return <Txt role="second" tone="muted" accessibilityRole="header" style={styles.heading}>{children}</Txt>;
}

/** One thing to read or to do, set off from what is around it. */
export function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.group }]}>{children}</View>;
}

type ToggleProps = { title: string; under?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void };

/** The whole row is the switch. */
export function Toggle({ title, under, on, disabled = false, onChange }: ToggleProps) {
  const theme = useTheme();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    at.value = withSpring(on ? 1 : 0, settle(pill.front));
  }, [on, at]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * KNOB_WAY }] }));
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on, disabled }} accessibilityLabel={title}
      accessibilityHint={under} disabled={disabled} onPress={() => onChange(!on)}
      style={[styles.toggle, disabled && styles.off]}>
      <View style={styles.beside}>
        <Txt>{title}</Txt>
        {under && <Txt role="second" tone="muted">{under}</Txt>}
      </View>
      <View style={[styles.rail, { backgroundColor: on ? theme.text : theme.secondary }]}>
        <Animated.View style={[styles.knob, { backgroundColor: on ? theme.onText : theme.muted }, style]} />
      </View>
    </Pressable>
  );
}

type SegmentProps<T extends string> = {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
};

/** One of a few. The pill behind the words runs ahead with its front edge and is followed by the other one. */
export function Segment<T extends string>({ label, value, options, onChange }: SegmentProps<T>) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const chosen = Math.max(0, options.findIndex((option) => option.value === value));
  const style = useSlidingPill(chosen, width / options.length);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segment}>
      <Txt>{label}</Txt>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={[styles.options, { backgroundColor: theme.secondary }]}>
        {width > 0 && <Animated.View style={[styles.pill, { backgroundColor: theme.text }, style]} />}
        {options.map((option, index) => (
          <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: index === chosen }}
            onPress={() => onChange(option.value)} style={styles.option}>
            <Txt role="second" tone={index === chosen ? 'onText' : 'text'} numberOfLines={2} style={styles.centre}>
              {option.label}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The style of a pill that is `unit` wide and stands behind the item with this number. */
function useSlidingPill(index: number, unit: number) {
  const left = useSharedValue(index);
  const right = useSharedValue(index + 1);
  useEffect(() => {
    const isForward = index > left.value;
    left.value = withSpring(index, settle(isForward ? pill.back : pill.front));
    right.value = withSpring(index + 1, settle(isForward ? pill.front : pill.back));
  }, [index, left, right]);
  return useAnimatedStyle(() => ({
    width: unit,
    transform: [{ translateX: left.value * unit }, { scaleX: right.value - left.value }],
  }));
}

type SliderProps = {
  label: string;
  value: number;
  /** Both above zero. */
  range: readonly [low: number, high: number];
  format: (value: number) => string;
  /** Once, when the finger lifts. */
  onChange: (value: number) => void;
  onPad?: boolean;
};

const STEPS = 20;   // for a screen reader
const THUMB = 28;

/** For factors: half and double are equally far from 1. */
export function Slider({ label, value, range: [low, high], format, onChange, onPad }: SliderProps) {
  const theme = useTheme(onPad);
  const [width, setWidth] = useState(0);
  const [held, setHeld] = useState<number | null>(null);

  const valueAt = (share: number) => low * (high / low) ** Math.min(1, Math.max(0, share));
  const shareOf = (at: number) => Math.log(at / low) / Math.log(high / low);
  const share = shareOf(held ?? value);
  const under = (event: GestureResponderEvent) =>
    valueAt((event.nativeEvent.locationX - THUMB / 2) / (width - THUMB));

  const onAction = ({ nativeEvent }: AccessibilityActionEvent) =>
    onChange(valueAt(share + (nativeEvent.actionName === 'increment' ? 1 : -1) / STEPS));

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: format(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={onAction}
    >
      <View style={styles.words}>
        <Txt role="second" tone="muted" onPad={onPad}>{label}</Txt>
        <Txt role="second" onPad={onPad}>{format(held ?? value)}</Txt>
      </View>
      <View
        testID={label}
        style={styles.track}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => width > THUMB}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => setHeld(under(event))}
        onResponderMove={(event) => setHeld(under(event))}
        onResponderRelease={(event) => {
          setHeld(null);
          onChange(under(event));
        }}
        onResponderTerminate={() => setHeld(null)}
      >
        {/* The children take no touches: `locationX` has to be the track's. */}
        <View pointerEvents="none" style={[styles.line, { backgroundColor: theme.secondary }]} />
        <View pointerEvents="none"
          style={[styles.line, styles.filled, { backgroundColor: theme.text, width: THUMB / 2 + share * Math.max(0, width - THUMB) }]} />
        <View
          pointerEvents="none"
          style={[styles.thumb, held !== null && styles.held, { backgroundColor: theme.onText, borderColor: theme.text, left: share * Math.max(0, width - THUMB) }]}
        />
      </View>
    </View>
  );
}

const KNOB = 22;
const KNOB_WAY = 20;

const styles = StyleSheet.create({
  off: { opacity: 0.4 },
  toggle: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: size.space[2], paddingVertical: size.space[1] },
  beside: { flex: 1 },
  rail: { width: KNOB + KNOB_WAY + 6, height: KNOB + 6, borderRadius: size.row, padding: 3 },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2 },
  segment: { gap: size.space[1], paddingVertical: size.space[1] },
  options: { flexDirection: 'row', borderRadius: size.row, overflow: 'hidden' },
  option: { flex: 1, minHeight: size.row, justifyContent: 'center', padding: size.space[0] },
  pill: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: size.row, transformOrigin: 'left' },
  centre: { textAlign: 'center' },
  row: {
    minHeight: 56, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end',
    gap: size.space[1],
  },
  press: {
    minHeight: size.row, flexGrow: 1, flexShrink: 1, flexBasis: 200, flexDirection: 'row', alignItems: 'center',
    gap: size.space[2],
  },
  text: { flex: 1 },
  tile: { width: 36, height: 36, borderRadius: size.inner, alignItems: 'center', justifyContent: 'center' },
  group: { borderRadius: 20, paddingHorizontal: size.space[2], paddingVertical: size.space[1] },
  chosen: { fontWeight: '700' },
  heading: { marginTop: size.space[1], paddingHorizontal: size.space[2] },
  card: { borderRadius: 20, padding: size.space[3], gap: size.space[1] },
  words: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: size.row, justifyContent: 'center' },
  line: { height: 10, borderRadius: 5 },
  filled: { position: 'absolute', left: 0 },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2, borderWidth: 3 },
  held: { transform: [{ scale: 1.15 }] },
});
