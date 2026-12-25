import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { t } from '../i18n';
import { opensAt, restOf, stopsFor } from '../lib/stops';
import { useWindowSize } from '../lib/window';
import { size, spring, useTheme } from '../theme';
import { Txt } from './Txt';

type Props = {
  open: boolean; onClose: () => void; title: string;
  /** In place of the title. */
  head?: ReactNode;
  children: ReactNode;
};

const MEANT = 10;
const GONE_MS = 240;
const SHADED = 0.4;     // of the window: with so much of the sheet in sight, what is behind it is as dark as it gets

/**
 * Comes from below and stands where the user leaves it: all of it, half or only its head (lib/stops.ts). Only when all of it is seen
 * its rows scroll. Drawn down past the last place, a touch outside and Android's back close it, and it slides out. Whoever draws it
 * hides what is behind it from a screen reader (`importantForAccessibility`).
 */
export function Sheet(props: Props) {
  const { open } = props;
  const [isThere, setThere] = useState(open);
  if (open && !isThere) setThere(true);
  const last = useRef(props);           // what it showed while it was open: the caller may have forgotten it by now
  if (open) last.current = props;
  useEffect(() => {
    if (open || !isThere) return undefined;
    const timer = setTimeout(() => setThere(false), GONE_MS);
    return () => clearTimeout(timer);
  }, [open, isThere]);
  return open || isThere ? <OpenSheet {...last.current} open={open} /> : null;
}

function OpenSheet({ open, onClose, title, head, children }: Props) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { height: window } = useWindowSize();
  const [stop, setStop] = useState(1);           // which of its places, from the top one
  const height = useSharedValue(0);
  const down = useSharedValue(window);           // below the screen until it is measured
  const drawn = useSharedValue(0);
  const scrolled = useSharedValue(0);
  const isLeaving = useSharedValue(false);

  useEffect(() => {
    if (!open) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [open, onClose]);

  const goTo = (index: number, tall: number) => {
    'worklet';
    const stops = stopsFor(tall, window);
    const at = Math.min(index, stops.length - 1);
    down.value = withSpring(stops[at]!, spring);
    scheduleOnRN(setStop, at);
  };
  const leave = () => {
    'worklet';
    if (isLeaving.value) return;
    isLeaving.value = true;
    down.value = withTiming(Math.max(height.value, 1), { duration: GONE_MS, easing: Easing.out(Easing.cubic) });
  };
  useEffect(() => {
    if (!open) {
      scheduleOnUI(leave);
    } else if (isLeaving.value) {                // asked for again while it was on its way out
      isLeaving.value = false;
      goTo(opensAt(height.value, window), height.value);
    }
  }, [open]);
  // What the UI thread has is not read here: it is there only a moment after it was set.
  const isLaid = useRef(false);
  const lay = (now: number) => {
    height.value = now;
    if (isLaid.current) {
      if (open) goTo(stop, now);
      return;
    }
    isLaid.current = true;
    down.value = now;
    goTo(opensAt(now, window), now);
    // A screen reader goes from row to row, also to those that would be below the screen.
    void AccessibilityInfo.isScreenReaderEnabled().then((isOn) => isOn && goTo(0, now));
  };

  /** By its head it is always the sheet that is drawn; by its rows only when they are at their beginning. */
  const pull = (isHead: boolean) => Gesture.Pan()
    .withTestId(`${title}.${isHead ? 'head' : 'rows'}`)
    .activeOffsetY([-MEANT, MEANT])
    .failOffsetX([-MEANT, MEANT])
    .onStart(() => {
      drawn.value = 0;
    })
    .onUpdate(({ translationY }) => {
      const way = translationY - drawn.value;
      drawn.value = translationY;
      if (isLeaving.value || (down.value === 0 && (way < 0 || (!isHead && scrolled.value > 0)))) return;    // the rows scroll
      down.value = Math.max(0, down.value + way);
    })
    .onEnd(({ velocityY }) => {
      if (isLeaving.value || down.value === 0) return;
      const rest = restOf(down.value, velocityY, stopsFor(height.value, window), height.value);
      if (rest >= 0) {
        goTo(rest, height.value);
      } else {
        leave();
        scheduleOnRN(onClose);
      }
    });
  const isUp = stop === 0;
  const rows = Gesture.Native();
  const onScroll = useAnimatedScrollHandler((event) => {
    scrolled.value = event.contentOffset.y;
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: down.value }] }));
  const shade = useAnimatedStyle(() => ({
    opacity: height.value === 0 ? 0 : Math.min(1, Math.max(0, (height.value - down.value) / Math.min(height.value, window * SHADED))),
  }));

  return (
    <View pointerEvents={open ? 'auto' : 'none'} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.shade, shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('action.close')} onPress={onClose}
          style={StyleSheet.absoluteFill} />
      </Animated.View>
      <View pointerEvents="box-none" style={styles.place}>
        <Animated.View testID="sheet"
          onLayout={(event) => lay(event.nativeEvent.layout.height)}
          style={[styles.sheet, { backgroundColor: theme.sheet, maxHeight: window - top - size.space[1] }, style]}
        >
          <GestureDetector gesture={pull(true)}>
            <View style={styles.head}>
              <View style={[styles.handle, { backgroundColor: theme.line }]} />
              {head ?? <Txt role="title" accessibilityRole="header" style={styles.title}>{title}</Txt>}
            </View>
          </GestureDetector>
          <GestureDetector gesture={Gesture.Simultaneous(pull(false), rows)}>
            <Animated.ScrollView testID="sheet.list" alwaysBounceVertical={false} overScrollMode="never" scrollEnabled={isUp} onScroll={onScroll}
              contentContainerStyle={[styles.content, { paddingBottom: bottom + size.space[3] }]}>
              {children}
            </Animated.ScrollView>
          </GestureDetector>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shade: { backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  place: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    alignSelf: 'center', width: '100%', maxWidth: 560, overflow: 'hidden',
    borderTopLeftRadius: 28, borderTopRightRadius: 28,
  },
  head: { paddingHorizontal: size.space[3], paddingBottom: size.space[2] },
  title: { fontSize: 24, lineHeight: 32, paddingHorizontal: size.space[1] },
  handle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, marginVertical: size.space[2] },
  content: { paddingHorizontal: size.space[3], gap: size.space[2] },
});
