import { useEffect, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn, FadeOut, SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { t } from '../i18n';
import { size, spring, useTheme } from '../theme';
import { Txt } from './Txt';

type Props = { open: boolean; onClose: () => void; title: string; children: ReactNode };

const FAR = 0.3;        // of its height
const FAST = 800;       // dp a second

/**
 * Comes from below; its handle, a touch outside and Android's back close it. Whoever draws it hides what is behind it
 * from a screen reader (`importantForAccessibility`).
 */
export function Sheet({ open, ...rest }: Props) {
  return open ? <OpenSheet {...rest} /> : null;
}

function OpenSheet({ onClose, title, children }: Omit<Props, 'open'>) {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { height: window } = useWindowDimensions();
  const height = useSharedValue(window);
  const down = useSharedValue(0);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const drag = Gesture.Pan()
    .onUpdate((event) => {
      down.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (event.velocityY > FAST || down.value > height.value * FAR) scheduleOnRN(onClose);
      else down.value = withSpring(0, spring);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: down.value }] }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn} exiting={FadeOut} style={[StyleSheet.absoluteFill, styles.shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('action.close')} onPress={onClose}
          style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View entering={SlideInDown} exiting={SlideOutDown} pointerEvents="box-none" style={styles.place}>
        <Animated.View
          onLayout={(event) => { height.value = event.nativeEvent.layout.height; }}
          style={[styles.sheet, style, {
            backgroundColor: theme.card, maxHeight: window * 0.85, paddingBottom: bottom + size.space[3] }]}
        >
          <GestureDetector gesture={drag}>
            <View style={styles.head}>
              <View style={[styles.handle, { backgroundColor: theme.line }]} />
              <Txt role="title" accessibilityRole="header">{title}</Txt>
            </View>
          </GestureDetector>
          <ScrollView alwaysBounceVertical={false} contentContainerStyle={styles.content}>{children}</ScrollView>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  shade: { backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  place: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    alignSelf: 'center', width: '100%', maxWidth: 560,
    borderTopLeftRadius: size.card * 1.5, borderTopRightRadius: size.card * 1.5,
  },
  head: { paddingHorizontal: size.space[4], paddingBottom: size.space[1] },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginVertical: size.space[2] },
  content: { paddingHorizontal: size.space[4], gap: size.space[1] },
});
