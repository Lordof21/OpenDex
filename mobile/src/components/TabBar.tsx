import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { haptic } from '../bridge';
import { t, type Key } from '../i18n';
import { noteGesture } from '../state/tips';
import { pill, settle, size, useTheme } from '../theme';
import type { Icon } from '../ui/Button';
import { Txt } from '../ui/Txt';

export type TabItem<T extends string> = { tab: T; name: Key; icon: Icon };

type Props<T extends string> = {
  tabs: readonly TabItem<T>[];
  tab: T;
  /** One round button in the corner: the pad and a live picture need the room. */
  compact: boolean;
  /** The corner is the left one. */
  mirrored: boolean;
  /** The tab with something new, which is none of its own when it is in front. */
  dot: T | null;
  onChange: (tab: T) => void;
  /** How far a sliding bubble has left the present tab, -1 to 1: the screens behind it move a little with it. */
  slide: SharedValue<number>;
};

const HOLD_MS = 180;
const GIVE_UP = 40;        // dp upwards
const MEANT = 12;          // dp sideways: less is a finger that only rested on the button
const OPEN_MS = 4_000;
const CELL = 84;
const HEIGHT = 60;
/** What the compact bar takes from its corner upwards. */
export const CORNER = HEIGHT + size.space[2];

/** Touch a tab to go there; or hold, slide along the bar and let go. */
export function TabBar<T extends string>({ tabs, tab, compact, mirrored, dot, onChange, slide }: Props<T>) {
  const theme = useTheme(compact);
  const { bottom } = useSafeAreaInsets();
  const { width: window } = useWindowDimensions();
  const [isTouched, setTouched] = useState(false);   // the compact bar is open for a moment
  const isOpen = !compact || isTouched;

  const now = tabs.findIndex((item) => item.tab === tab);
  const last = tabs.length - 1;
  const whole = tabs.length * CELL;
  const margin = size.space[3];
  const left = !compact ? (window - whole) / 2 : mirrored ? margin : window - margin - whole;

  const front = useSharedValue(now + 1);
  const back = useSharedValue(now);
  const grown = useSharedValue(0);
  const over = useSharedValue(now);
  const isMeant = useSharedValue(false);

  const settleAt = (index: number) => {
    'worklet';
    const isForward = index > back.value;
    back.value = withSpring(index, settle(isForward ? pill.back : pill.front));
    front.value = withSpring(index + 1, settle(isForward ? pill.front : pill.back));
  };
  useEffect(() => settleAt(now), [now]);

  useEffect(() => {
    if (!isTouched) return undefined;
    const timer = setTimeout(() => setTouched(false), OPEN_MS);
    return () => clearTimeout(timer);
  }, [isTouched, tab]);

  const choose = (index: number, way: 'tab_tap' | 'tab_slide') => {
    const chosen = tabs[index];
    if (!chosen) return;
    noteGesture(way);
    setTouched(false);
    if (chosen.tab !== tab) onChange(chosen.tab);
  };

  const hold = Gesture.Pan()
    .withTestId('tabs.hold')
    .activateAfterLongPress(HOLD_MS)
    .onStart(() => {
      isMeant.value = false;
      over.value = now;
      grown.value = withSpring(1, settle(pill.front));
      scheduleOnRN(setTouched, true);
      scheduleOnRN(haptic, 'start');
    })
    .onUpdate(({ absoluteX, translationX, translationY }) => {
      if (over.value < 0) return;                     // given up
      if (translationY < -GIVE_UP) {
        over.value = -1;
        settleAt(now);
        scheduleOnRN(noteGesture, 'tab_kept');
        slide.value = withSpring(0, settle(pill.back));
        return;
      }
      isMeant.value = isMeant.value || Math.abs(translationX) > MEANT;
      if (!isMeant.value) return;
      const at = Math.min(last, Math.max(0, (absoluteX - left) / CELL - 0.5));
      back.value = at;
      front.value = at + 1;
      slide.value = Math.min(1, Math.max(-1, at - now));
      if (Math.round(at) !== over.value) {
        over.value = Math.round(at);
        scheduleOnRN(haptic, 'tick');
      }
    })
    .onFinalize((_event, success) => {
      grown.value = withSpring(0, settle(pill.back));
      slide.value = withSpring(0, settle(pill.back));
      const chosen = success && isMeant.value ? over.value : -1;
      settleAt(chosen < 0 ? now : chosen);
      if (chosen >= 0) scheduleOnRN(choose, chosen, 'tab_slide');
    });
  const touch = Gesture.Tap()
    .withTestId('tabs.touch')
    .maxDuration(HOLD_MS)
    .onEnd(({ x }) => {
      if (isOpen) scheduleOnRN(choose, Math.min(last, Math.floor(x / CELL)), 'tab_tap');
      else scheduleOnRN(setTouched, true);
    });

  const bubble = useAnimatedStyle(() => ({
    transform: [
      { translateX: back.value * CELL }, { scaleX: front.value - back.value }, { scaleY: 1 + 0.12 * grown.value }],
  }));

  return (
    <View pointerEvents="box-none"
      style={[styles.place, { left, width: whole, bottom: Math.max(bottom, size.space[2]) + size.space[1] }]}>
      <GestureDetector gesture={Gesture.Race(hold, touch)}>
        <View
          accessibilityRole="tablist"
          style={[
            styles.bar, { backgroundColor: theme.card, width: isOpen ? whole : HEIGHT },
            { alignSelf: mirrored ? 'flex-start' : 'flex-end' }]}
        >
          {isOpen && <Animated.View style={[styles.bubble, { backgroundColor: theme.secondary }, bubble]} />}
          {tabs.map(({ tab: one, name, icon: Sign }, index) => (
            // Fingers are the detector's. For a screen reader these are three plain tabs, open or not.
            <View
              key={one}
              accessible
              accessibilityRole="tab"
              accessibilityLabel={t(name)}
              accessibilityState={{ selected: one === tab }}
              accessibilityValue={one === dot ? { text: t('tab.news') } : undefined}
              accessibilityActions={[{ name: 'activate' }]}
              onAccessibilityAction={() => choose(index, 'tab_tap')}
              style={isOpen ? styles.cell : one === tab ? styles.only : styles.none}
            >
              <View>
                <Sign size={22} color={one === tab ? theme.text : theme.muted} />
                {(isOpen ? one === dot : dot !== null) && (
                  <View testID={`dot.${one}`} style={[styles.dot, { backgroundColor: theme.warning }]} />
                )}
              </View>
              {isOpen && (
                <Txt role="small" onPad={compact} tone={one === tab ? 'text' : 'muted'} numberOfLines={1}>{t(name)}</Txt>
              )}
            </View>
          ))}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute' },
  bar: { height: HEIGHT, flexDirection: 'row', borderRadius: HEIGHT / 2, overflow: 'hidden' },
  bubble: {
    position: 'absolute', left: 0, top: size.space[0], bottom: size.space[0], width: CELL, borderRadius: HEIGHT / 2,
    transformOrigin: 'left',
  },
  cell: { width: CELL, alignItems: 'center', justifyContent: 'center', gap: 2 },
  only: { width: HEIGHT, alignItems: 'center', justifyContent: 'center' },
  none: { width: 0, opacity: 0 },
  dot: { position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4 },
});
