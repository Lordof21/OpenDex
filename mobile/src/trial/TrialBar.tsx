import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { snapshot } from '../bridge';
import { RANGE, setSetting, usePadProps } from '../state/settings';
import { size, useTheme } from '../theme';
import { Slider } from '../ui/parts';
import { Txt } from '../ui/Txt';

/**
 * Only in development builds, and only with EXPO_PUBLIC_TRIAL=1: the pad's two speeds, and two ways to keep the app busy while a finger moves. The words
 * are not translated, nobody but us sees them.
 */
export function TrialBar() {
  const { pointerSpeed, scrollSpeed, scrollNatural } = usePadProps();
  const [isLocked, setLocked] = useState(false);
  const [isMoving, setMoving] = useState(false);
  useEffect(() => (isLocked ? lockJavaScript() : undefined), [isLocked]);
  return (
    <View style={styles.bar}>
      {isMoving && <Movement />}
      <Slider onPad label="İmleç hızı" format={times} range={RANGE.pointerSpeed} value={pointerSpeed}
        onChange={(value) => setSetting('pointerSpeed', value)} />
      <Slider onPad label="Kaydırma hızı" format={times} range={RANGE.scrollSpeed} value={scrollSpeed}
        onChange={(value) => setSetting('scrollSpeed', value)} />
      <View style={styles.row}>
        <Switch label="Doğal kaydırma" on={scrollNatural}
          onPress={() => setSetting('scrollNatural', !scrollNatural)} />
        <Switch label="JS'i 200 ms kilitle" on={isLocked} onPress={() => setLocked(!isLocked)} />
        <Switch label="Animasyonu oynat" on={isMoving} onPress={() => setMoving(!isMoving)} />
      </View>
      <Waiting />
    </View>
  );
}

const times = (value: number) => `×${value.toFixed(2)}`;

/** 200 ms of nothing, twice a second, until stopped. */
function lockJavaScript(): () => void {
  const timer = setInterval(() => {
    const end = performance.now() + 200;
    while (performance.now() < end);
  }, 500);
  return () => clearInterval(timer);
}

/** Eight blocks that never rest, on the thread that also reads the finger. */
function Movement() {
  return (
    <View style={styles.row}>
      {Array.from({ length: 8 }, (_, index) => <Block key={index} pace={400 + index * 90} />)}
    </View>
  );
}

function Block({ pace }: { pace: number }) {
  const theme = useTheme(true);
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(1, { duration: pace }), -1, true);
  }, [turn, pace]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.3 + 0.7 * turn.value,
    transform: [{ translateY: 24 * turn.value }, { rotate: `${360 * turn.value}deg` }],
  }));
  return <Animated.View style={[styles.block, { backgroundColor: theme.muted }, style]} />;
}

/** How long the last packets of motion waited on this phone, once a second. */
function Waiting() {
  const [text, setText] = useState('');
  useEffect(() => {
    const timer = setInterval(() => {
      const { count, p50, p95 } = snapshot().motion;
      setText(`${count} paket · p50 ${p50 / 1_000} ms · p95 ${p95 / 1_000} ms`);
    }, 1_000);
    return () => clearInterval(timer);
  }, []);
  return <Txt role="mono" tone="muted" onPad>{text}</Txt>;
}

function Switch({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const theme = useTheme(true);
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} onPress={onPress}
      style={[styles.switch, { backgroundColor: on ? theme.text : theme.secondary }]}>
      <Txt role="small" tone={on ? 'onText' : 'text'} onPad>{label}</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: size.space[3], gap: size.space[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: size.space[1] },
  switch: { height: 40, justifyContent: 'center', paddingHorizontal: size.space[3], borderRadius: 20 },
  block: { width: 24, height: 24, borderRadius: 6 },
});
