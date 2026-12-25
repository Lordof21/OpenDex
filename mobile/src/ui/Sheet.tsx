import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn, FadeOut, SlideInDown, SlideOutDown, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { t } from '../i18n';
import { useWindowSize } from '../lib/window';
import { size, spring, useTheme } from '../theme';
import { Txt } from './Txt';

type Props = {
  open: boolean; onClose: () => void; title: string;
  /** In place of the title. */
  head?: ReactNode;
  children: ReactNode;
};

const FAR = 0.3;        // of what is seen of it
const FAST = 800;       // dp a second
const FIRST = 0.62;     // of the window: a longer one opens this far, and is drawn up from there
const NEARLY = 0.08;    // of the window: for less there is no second height
const MEANT = 10;

/**
 * Comes from below. Drawn up it fills the screen, and only then its rows scroll; its handle, a pull down, a touch outside
 * and Android's back close it. Whoever draws it hides what is behind it from a screen reader (`importantForAccessibility`).
 */
export function Sheet({ open, ...rest }: Props) {
  return open ? <OpenSheet {...rest} /> : null;
}

function OpenSheet({ onClose, title, head, children }: Omit<Props, 'open'>) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { height: window } = useWindowSize();
  const [isUp, setUp] = useState(true);          // all of it is seen
  const height = useSharedValue(0);
  const first = useSharedValue(0);               // how far it is pushed down when it opens
  const down = useSharedValue(0);
  const drawn = useSharedValue(0);
  const scrolled = useSharedValue(0);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const goTo = (place: number) => {
    'worklet';
    down.value = withSpring(place, spring);
    scheduleOnRN(setUp, place === 0);
  };
  // What the UI thread has is not read here: it is there only a moment after it was set.
  const isLaid = useRef(false);
  const lay = (now: number) => {
    const over = now - window * FIRST;
    const place = over > window * NEARLY ? over : 0;
    height.value = now;
    first.value = place;
    if (!isLaid.current) {
      isLaid.current = true;
      down.value = place;
      setUp(place === 0);
      // A screen reader goes from row to row, also to those that would be below the screen.
      void AccessibilityInfo.isScreenReaderEnabled().then((isOn) => isOn && goTo(0));
    } else if (!isUp) {
      goTo(place);
    }
  };

  const pull = () => Gesture.Pan()
    .activeOffsetY([-MEANT, MEANT])
    .failOffsetX([-MEANT, MEANT])
    .onStart(() => {
      drawn.value = 0;
    })
    .onUpdate(({ translationY }) => {
      const way = translationY - drawn.value;
      drawn.value = translationY;
      if (down.value === 0 && (way < 0 || scrolled.value > 0)) return;    // the rows scroll
      down.value = Math.max(0, down.value + way);
    })
    .onEnd(({ velocityY }) => {
      if (down.value === 0) return goTo(0);
      const past = down.value - first.value;
      if (past > (height.value - first.value) * FAR || (velocityY > FAST && past >= 0)) scheduleOnRN(onClose);
      else if (Math.abs(velocityY) > FAST) goTo(velocityY > 0 ? first.value : 0);
      else goTo(down.value < first.value / 2 ? 0 : first.value);
    });
  const rows = Gesture.Native();
  const onScroll = useAnimatedScrollHandler((event) => {
    scrolled.value = event.contentOffset.y;
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: down.value }] }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn} exiting={FadeOut} style={[StyleSheet.absoluteFill, styles.shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('action.close')} onPress={onClose}
          style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View entering={SlideInDown} exiting={SlideOutDown} pointerEvents="box-none" style={styles.place}>
        <Animated.View testID="sheet"
          onLayout={(event) => lay(event.nativeEvent.layout.height)}
          style={[styles.sheet, { backgroundColor: theme.sheet, maxHeight: window - top - size.space[1] }, style]}
        >
          <GestureDetector gesture={pull()}>
            <View style={styles.head}>
              <View style={[styles.handle, { backgroundColor: theme.line }]} />
              {head ?? <Txt role="title" accessibilityRole="header" style={styles.title}>{title}</Txt>}
            </View>
          </GestureDetector>
          <GestureDetector gesture={Gesture.Simultaneous(pull(), rows)}>
            <Animated.ScrollView alwaysBounceVertical={false} overScrollMode="never" scrollEnabled={isUp} onScroll={onScroll}
              contentContainerStyle={[styles.content, { paddingBottom: bottom + size.space[3] }]}>
              {children}
            </Animated.ScrollView>
          </GestureDetector>
        </Animated.View>
      </Animated.View>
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
