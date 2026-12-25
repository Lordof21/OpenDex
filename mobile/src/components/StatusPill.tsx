import Usb from 'lucide-react-native/icons/usb';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStatus } from '../state/status';
import { useShaded } from '../lib/shade';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { ShadedIcon } from '../ui/ShadedIcon';
import { ShadedTxt } from '../ui/Txt';
import { useAction } from './actions';

/** What it takes at the top of a screen, in dp. */
export const PILL = 64;

type Props = {
  onOpen: () => void;
  onPair: () => void;
  onPad?: boolean;
  /** Something else needs the place: it only shows when there is something to say. */
  quiet?: boolean;
};

/**
 * Which PC and whether it is there, or the one thing that is in the way and the button for it. A full dot or a hollow
 * one, so that the colour does not say it alone. A touch opens the status sheet.
 */
export function StatusPill({ onOpen, onPair, onPad, quiet }: Props) {
  const theme = useTheme(onPad);
  const card = useShaded('backgroundColor', 'card');
  const { top } = useSafeAreaInsets();
  const { status, line } = useStatus();
  const { run, busy, said } = useAction({ onExplain: onOpen, onPair });
  const { text, tone, action, hasUpdate } = status;
  if (quiet && tone === 'ok' && !said) return null;
  const colour = { ok: theme.connected, busy: theme.muted, warn: theme.warning, error: theme.error, off: theme.muted }[tone];
  return (
    <View pointerEvents="box-none" style={[styles.place, { top: top + size.space[1] }]}>
      <Pressable accessibilityRole="button" onPress={onOpen} hitSlop={size.space[0]}
        style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
        <Animated.View style={[StyleSheet.absoluteFill, card]} />
        <View style={styles.around}>
          <View style={[styles.halo, { backgroundColor: colour }]} />
          <View testID="dot"
          style={[styles.dot, tone === 'ok' ? { backgroundColor: colour } : { borderColor: colour, borderWidth: 1.5 }]} />
        </View>
        <ShadedTxt role="second" numberOfLines={said ? 2 : 1} accessibilityLiveRegion="polite" style={styles.text}>
          {said ?? text}
        </ShadedTxt>
        {tone === 'ok' && line === 'usb' && <ShadedIcon icon={Usb} size={18} tone="muted" />}
        {hasUpdate && <View testID="update" style={[styles.news, { backgroundColor: theme.warning }]} />}
        {tone === 'busy' && action === null && <Searching colour={theme.muted} />}
      </Pressable>
      {action && !said && (
        <Button small onPad={onPad} label={action.label} busy={busy} onPress={() => run(action.name)} />
      )}
    </View>
  );
}

/** How long it takes nobody knows, so the line only shows that something is going on. */
function Searching({ colour }: { colour: string }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(1, { duration: 1_100 }), -1, true);
  }, [turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: turn.value * TRAVEL }] }));
  return (
    <View pointerEvents="none" style={styles.track}>
      <Animated.View style={[styles.runner, { backgroundColor: colour }, style]} />
    </View>
  );
}

const TRAVEL = 48;

const styles = StyleSheet.create({
  place: {
    position: 'absolute', left: size.space[3], right: size.space[3], flexDirection: 'row', flexWrap: 'wrap',
    justifyContent: 'center', alignItems: 'center', gap: size.space[1],
  },
  pill: {
    minHeight: 40, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: size.space[1], overflow: 'hidden',
    paddingLeft: size.space[2], paddingRight: size.space[3], paddingVertical: size.space[1], borderRadius: size.row,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  news: { width: 6, height: 6, borderRadius: 3 },
  text: { flexShrink: 1, maxWidth: 260, fontWeight: '600' },
  pressed: { transform: [{ scale: 0.96 }] },
  around: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  halo: { ...StyleSheet.absoluteFill, borderRadius: 10, opacity: 0.22 },
  track: { position: 'absolute', bottom: 0, alignSelf: 'center', left: '50%', width: TRAVEL + 24, marginLeft: -36 },
  runner: { width: 24, height: 2, borderRadius: 1 },
});
