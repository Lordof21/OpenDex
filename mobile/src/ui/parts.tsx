import { useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent } from 'react-native';
import { size, useTheme } from '../theme';
import { Txt } from './Txt';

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
  words: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: size.row, justifyContent: 'center' },
  line: { height: 4, borderRadius: 2 },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2 },
});
