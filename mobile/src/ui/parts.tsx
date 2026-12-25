import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent } from 'react-native';
import { size, useTheme } from '../theme';
import type { Icon } from './Button';
import { Txt } from './Txt';

type RowProps = {
  title: string;
  under?: string;
  icon?: Icon;
  /** At the end of the row, or below it when the letters are large. */
  children?: ReactNode;
  onPress?: () => void;
};

export function Row({ title, under, icon: Sign, children, onPress }: RowProps) {
  const theme = useTheme();
  const words = (
    <>
      {Sign && <Sign size={20} color={theme.muted} />}
      <View style={styles.text}>
        <Txt>{title}</Txt>
        {under && <Txt role="second" tone="muted">{under}</Txt>}
      </View>
    </>
  );
  return (
    <View style={styles.row}>
      {onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress}
          style={({ pressed }) => [styles.press, { opacity: pressed ? 0.6 : 1 }]}>
          {words}
        </Pressable>
      ) : <View style={styles.press}>{words}</View>}
      {children}
    </View>
  );
}

/** One thing to read or to do, set off from what is around it. */
export function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card }]}>{children}</View>;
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
const THUMB = 24;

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
        <View pointerEvents="none" style={[styles.line, { backgroundColor: theme.line }]} />
        <View
          pointerEvents="none"
          style={[styles.thumb, { backgroundColor: theme.text, left: share * Math.max(0, width - THUMB) }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.row, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end',
    gap: size.space[1],
  },
  press: {
    minHeight: size.row, flexGrow: 1, flexShrink: 1, flexBasis: 200, flexDirection: 'row', alignItems: 'center',
    gap: size.space[2],
  },
  text: { flexShrink: 1 },
  card: { borderRadius: size.card, padding: size.space[3], gap: size.space[1] },
  words: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: size.row, justifyContent: 'center' },
  line: { height: 4, borderRadius: 2 },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2 },
});
