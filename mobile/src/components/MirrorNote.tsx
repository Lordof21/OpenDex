import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t, type Key } from '../i18n';
import { size, useTheme } from '../theme';
import { Txt } from '../ui/Txt';

const SHOWN_MS = 5_000;

/**
 * Somebody clicks on the pad in the picture that OpenDeX shows of this phone. The pad keeps still then, or the PC's
 * pointer would push itself; this says why. `times` counts the attempts, and each one starts the time anew.
 */
export function useMirrorNote() {
  const [times, setTimes] = useState(0);
  useEffect(() => {
    if (times === 0) return undefined;
    const timer = setTimeout(() => setTimes(0), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [times]);
  return { isShown: times > 0, show: useCallback(() => setTimes((count) => count + 1), []) };
}

export const MirrorNote = () => <Note title="pad.mirrored" detail="pad.mirrored_detail" />;

/** What is looked at lies under another window on the PC. The note lets the touch through that brings it back. */
export const BehindNote = () => <Note title="live.behind" detail="live.behind_detail" />;

function Note({ title, detail }: { title: Key; detail: Key }) {
  const theme = useTheme(true);
  const { top } = useSafeAreaInsets();
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut} pointerEvents="none" accessibilityLiveRegion="polite"
      style={[styles.note, { top: top + 64, backgroundColor: theme.card }]}>
      <Txt onPad role="second" style={styles.title}>{t(title)}</Txt>
      <Txt onPad role="second" tone="muted">{t(detail)}</Txt>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  note: {
    position: 'absolute', left: size.space[3], right: size.space[3], gap: size.space[0], padding: size.space[3],
    borderRadius: size.card,
  },
  title: { fontWeight: '600' },
});
