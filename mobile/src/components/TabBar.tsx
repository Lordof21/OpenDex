import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { haptic } from '../bridge';
import { t, type Key } from '../i18n';
import { darkness, covered, page, useShaded } from '../lib/shade';
import { useWindowSize } from '../lib/window';
import { useTab } from '../state/tab';
import { noteGesture } from '../state/tips';
import { pill, settle, size, useTheme } from '../theme';
import type { Icon } from '../ui/Button';
import { ShadedIcon } from '../ui/ShadedIcon';
import { ShadedTxt } from '../ui/Txt';
import { itemAt, TabPeek, type PeekItem } from './TabPeek';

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
  /** Also for the tab that is in front already. */
  onChange: (tab: T) => void;
  /** What a held tab offers. Without anything it is only a tab. */
  peek?: (tab: T) => readonly PeekItem[] | null;
  /** The screens behind the list step back. */
  onPeek?: (isOpen: boolean) => void;
};

const HOLD_MS = 220;
const GIVE_UP = 40;        // dp upwards
const MEANT = 12;          // dp sideways: less is a finger that only rested on the button
const PULL = 0.18;         // of a screen: how far it can be drawn past the last one
const HINT = 0.06;         // of a screen: from the round button the finger is not where the screens are
const OPEN_MS = 4_000;
const GONE_MS = 180;
const CELL = 84;
const UNLIT = 0.66;        // of a tab that is not the present one
const HEIGHT = 60;
const WORDS = 18;           // what a tab's name takes below its picture
/** What the compact bar takes from its corner upwards. */
export const CORNER = HEIGHT + size.space[2];

/** What a held finger does: nothing yet, choose from the list, slide along the bar, or nothing any more. */
const RESTS = 0, PEEKS = 1, SLIDES = 2, GAVE_UP = 3;

/**
 * Touch a tab to go there; draw along the bar, and the screens come along; or hold one to see what is behind it, slide up to
 * something there and let go.
 */
export function TabBar<T extends string>({
  tabs, tab, compact, mirrored, dot, onChange, peek, onPeek,
}: Props<T>) {
  const theme = useTheme(compact);
  const { bottom } = useSafeAreaInsets();
  const { width: window, height: screen } = useWindowSize();
  const [isTouched, setTouched] = useState(false);   // the compact bar is open for a moment
  const isOpen = !compact || isTouched;
  const [held, setHeld] = useState<{ index: number; isOpen: boolean } | null>(null);

  const now = tabs.findIndex((item) => item.tab === tab);
  const last = tabs.length - 1;
  const whole = tabs.length * CELL;
  const margin = size.space[3];
  const middle = (window - whole) / 2;
  const corner = mirrored ? margin : window - margin - whole;
  const left = compact ? corner : middle;
  const low = Math.max(bottom, size.space[2]) + size.space[1];

  const front = useSharedValue(now + 1);
  const back = useSharedValue(now);
  const grown = useSharedValue(0);
  const over = useSharedValue(now);
  const doing = useSharedValue(RESTS);
  const item = useSharedValue(-1);
  const count = useSharedValue(0);
  const unfolded = useSharedValue(isOpen ? 1 : 0);

  const settleAt = (index: number) => {
    'worklet';
    const isForward = index > back.value;
    back.value = withSpring(index, settle(isForward ? pill.back : pill.front));
    front.value = withSpring(index + 1, settle(isForward ? pill.front : pill.back));
    page.value = withSpring(index, settle(pill.back));
  };
  useEffect(() => settleAt(now), [now]);
  useEffect(() => {
    unfolded.value = withSpring(isOpen ? 1 : 0, settle(pill.back));
  }, [isOpen, unfolded]);

  useEffect(() => {
    useTab.setState({ isBarOpen: compact && isTouched });
    return () => useTab.setState({ isBarOpen: false });
  }, [compact, isTouched]);

  const isPeeking = held?.isOpen === true;
  useEffect(() => {
    if (!isTouched || isPeeking) return undefined;
    const timer = setTimeout(() => setTouched(false), OPEN_MS);
    return () => clearTimeout(timer);
  }, [isTouched, isPeeking, tab]);
  useEffect(() => onPeek?.(isPeeking), [isPeeking, onPeek]);
  useEffect(() => {
    if (!held || held.isOpen) return undefined;
    const timer = setTimeout(() => setHeld(null), GONE_MS);
    return () => clearTimeout(timer);
  }, [held]);

  const choose = (index: number, way: 'tab_tap' | 'tab_slide') => {
    const chosen = tabs[index];
    if (!chosen) return;
    noteGesture(way);
    setTouched(false);
    onChange(chosen.tab);
  };
  const closePeek = useCallback(() => {
    count.value = 0;
    item.value = -1;
    setHeld((was) => was && { ...was, isOpen: false });
  }, [count, item]);
  const openPeek = (index: number) => {
    if (!tabs[index] || !peek?.(tabs[index].tab)) return;
    item.value = -1;
    haptic('start');
    setHeld({ index, isOpen: true });
  };
  const items = (held && tabs[held.index] && peek?.(tabs[held.index]!.tab) || []).map((one) => ({
    ...one,
    onPress: () => {
      closePeek();
      setTouched(false);
      noteGesture('tab_peek');
      one.onPress();
    },
  }));
  useEffect(() => {
    count.value = isPeeking ? items.length : 0;
  }, [isPeeking, items.length, count]);
  const take = (index: number) => items[index]?.onPress();

  /** `at`: which cell the bubble is over. */
  const slideTo = (at: number, follows: boolean) => {
    'worklet';
    const inside = Math.min(last, Math.max(0, at));
    back.value = inside;
    front.value = inside + 1;
    // Past the end the screen resists, so that the finger feels where it is.
    const beyond = Math.max(-1, Math.min(1, at - inside));
    page.value = follows ? inside + PULL * beyond : now + HINT * Math.max(-1, Math.min(1, inside - now));
    if (Math.round(inside) !== over.value) {
      over.value = Math.round(inside);
      scheduleOnRN(haptic, 'tick');
    }
  };
  const giveUp = () => {
    'worklet';
    doing.value = GAVE_UP;
    settleAt(now);
    scheduleOnRN(noteGesture, 'tab_kept');
  };
  const finish = (success: boolean) => {
    'worklet';
    grown.value = withSpring(0, settle(pill.back));
    const chosen = success && doing.value === SLIDES ? over.value : -1;
    if (doing.value !== PEEKS) settleAt(chosen < 0 ? now : chosen);
    if (chosen >= 0 && chosen !== now) scheduleOnRN(choose, chosen, 'tab_slide');
    if (success && doing.value === PEEKS && item.value >= 0) scheduleOnRN(take, item.value);
    doing.value = RESTS;
  };

  const drag = Gesture.Pan()
    .withTestId('tabs.drag')
    .enabled(isOpen && !isPeeking)
    .activeOffsetX([-MEANT, MEANT])
    .onStart(() => {
      doing.value = SLIDES;
      over.value = now;
      grown.value = withSpring(1, settle(pill.front));
    })
    .onUpdate(({ translationX, translationY }) => {
      if (doing.value !== SLIDES) return;
      if (translationY < -GIVE_UP) giveUp();
      else slideTo(now + translationX / CELL, true);
    })
    .onFinalize((_event, success) => {
      if (doing.value !== RESTS) finish(success);
    });
  const hold = Gesture.Pan()
    .withTestId('tabs.hold')
    .enabled(!isPeeking)
    .activateAfterLongPress(HOLD_MS)
    .onStart(({ absoluteX }) => {
      doing.value = RESTS;
      over.value = now;
      item.value = -1;
      grown.value = withSpring(1, settle(pill.front));
      if (isOpen) {
        doing.value = PEEKS;
        scheduleOnRN(openPeek, Math.min(last, Math.max(0, Math.floor((absoluteX - left) / CELL))));
      } else {
        scheduleOnRN(setTouched, true);
        scheduleOnRN(haptic, 'start');
      }
    })
    .onUpdate(({ absoluteX, absoluteY, translationX, translationY }) => {
      if (doing.value === GAVE_UP) return;
      if (doing.value === PEEKS && count.value > 0) {
        const under = itemAt(screen - low - HEIGHT - size.space[2] - absoluteY, count.value);
        if (under !== item.value) {
          item.value = under;
          if (under >= 0) scheduleOnRN(haptic, 'tick');
        }
        // Along the bar it means the tabs after all.
        if (under >= 0 || translationY < -MEANT || Math.abs(translationX) < 2 * MEANT) return;
        scheduleOnRN(closePeek);
      }
      if (translationY < -GIVE_UP) {
        giveUp();
        return;
      }
      if (doing.value !== SLIDES && Math.abs(translationX) <= MEANT) return;
      doing.value = SLIDES;
      slideTo((absoluteX - left) / CELL - 0.5, false);
    })
    .onFinalize((_event, success) => finish(success));
  const touch = Gesture.Tap()
    .withTestId('tabs.touch')
    .enabled(!isPeeking)
    .maxDuration(HOLD_MS)
    .onEnd(({ x: at }) => {
      if (isOpen) {
        const index = Math.min(last, Math.floor(at / CELL));
        settleAt(index);                              // before React has drawn anything
        scheduleOnRN(choose, index, 'tab_tap');
      } else {
        scheduleOnRN(setTouched, true);
      }
    });

  const bubble = useAnimatedStyle(() => ({
    opacity: unfolded.value,
    transform: [
      { translateX: back.value * CELL }, { scaleX: front.value - back.value }, { scaleY: 1 + 0.12 * grown.value }],
  }));
  // Its place and its colours come from the slide itself, so nothing is left to move when that is over.
  const place = useAnimatedStyle(() => (
    { transform: [{ translateX: middle + (corner - middle) * darkness(page.value, covered.value) }] }), [middle, corner]);
  const card = useShaded('backgroundColor', 'card');
  const mark = useShaded('backgroundColor', 'secondary');
  // Folded, the bar is pushed out behind the edge of its frame and what is on it stays: nothing is ever laid out anew.
  const away = (mirrored ? -1 : 1) * (whole - HEIGHT);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateX: away * (1 - unfolded.value) }] }), [away]);
  const still = useAnimatedStyle(() => ({ transform: [{ translateX: -away * (1 - unfolded.value) }] }), [away]);
  const { progress: keyboard } = useReanimatedKeyboardAnimation();
  const seen = useAnimatedStyle(() => ({ opacity: 1 - keyboard.value }));
  const button = mirrored ? HEIGHT / 2 : whole - HEIGHT / 2;    // the middle of the folded one

  return (
    <>
      <Animated.View pointerEvents="box-none" style={[styles.place, { width: whole, bottom: low }, place]}>
        <Animated.View pointerEvents="box-none" style={[styles.frame, seen]}>
        <GestureDetector gesture={Gesture.Race(drag, hold, touch)}>
          <Animated.View
            accessibilityRole="tablist"
            style={[styles.bar, card, bar]}
          >
            <Animated.View style={[styles.row, still]}>
            <Animated.View style={[styles.bubble, mark, bubble]} />
            {tabs.map(({ tab: one, name, icon: Sign }, index) => (
              // Fingers are the detector's. For a screen reader these are three plain tabs, open or not.
              <View
                key={one}
                accessible
                accessibilityRole="tab"
                accessibilityLabel={t(name)}
                accessibilityState={{ selected: one === tab }}
                accessibilityValue={one === dot ? { text: t('tab.news') } : undefined}
                accessibilityActions={[{ name: 'activate' }, ...(peek ? [{ name: 'longpress' }] : [])]}
                onAccessibilityAction={({ nativeEvent: { actionName } }) => (
                  actionName === 'longpress' ? openPeek(index) : choose(index, 'tab_tap'))}
                style={styles.cell}
              >
                <Lit index={index} at={back} unfolded={unfolded} way={one === tab ? button - (index + 0.5) * CELL : null}>
                  <ShadedIcon icon={Sign} size={22} />
                  {(isOpen ? one === dot : one === tab && dot !== null) && (
                    <View testID={`dot.${one}`} style={[styles.dot, { backgroundColor: theme.warning }]} />
                  )}
                </Lit>
                <Lit index={index} at={back} unfolded={unfolded}>
                  <ShadedTxt role="small" numberOfLines={1}>{t(name)}</ShadedTxt>
                </Lit>
              </View>
            ))}
            </Animated.View>
          </Animated.View>
        </GestureDetector>
        </Animated.View>
      </Animated.View>
      {held && (
        <TabPeek items={items} isOpen={held.isOpen} from={left + (held.index + 0.5) * CELL} onPad={compact}
          side={compact ? (mirrored ? 'left' : 'right') : held.index === 0 ? 'left' : held.index === last ? 'right' : 'center'}
          bar={{ bottom: low, height: HEIGHT }} over={item} onClose={closePeek} />
      )}
    </>
  );
}

type LitProps = {
  index: number;
  at: SharedValue<number>;
  /** 1 while the bar is open, 0 while it is one round button. */
  unfolded: SharedValue<number>;
  /** How far the picture on that button goes from here; without one it is not on it. */
  way?: number | null;
  children: ReactNode;
};

/** As bright as the bubble is near. */
function Lit({ index, at, unfolded, way = null, children }: LitProps) {
  const style = useAnimatedStyle(() => {
    const lit = 1 - (1 - UNLIT) * Math.min(1, Math.abs(index - at.value));
    const folded = 1 - unfolded.value;
    return {
      opacity: way === null ? lit * unfolded.value : lit + (1 - lit) * folded,
      transform: [{ translateX: (way ?? 0) * folded }, { translateY: way === null ? 0 : (WORDS / 2) * folded }],
    };
  }, [index, way]);
  return <Animated.View style={style}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: 0 },
  frame: { height: HEIGHT, borderRadius: HEIGHT / 2, overflow: 'hidden' },
  bar: { height: HEIGHT, borderRadius: HEIGHT / 2, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row' },
  bubble: {
    position: 'absolute', left: 0, top: size.space[0], bottom: size.space[0], width: CELL, borderRadius: HEIGHT / 2,
    transformOrigin: 'left',
  },
  cell: { width: CELL, alignItems: 'center', justifyContent: 'center', gap: 2 },
  dot: { position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4 },
});
