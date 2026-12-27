import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withSpring, type SharedValue,
} from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { scheduleOnRN } from 'react-native-worklets';
import { haptic } from '../bridge';
import { t, type Key } from '../i18n';
import { useDrift } from '../lib/drift';
import { rested } from '../lib/rest';
import { bar as unfolded, covered, darkness, page, useShaded, wordsDarkness } from '../lib/shade';
import { useLowerRoom, useWindowSize } from '../lib/window';
import { useTab } from '../state/tab';
import { noteGesture } from '../state/tips';
import { colors, pill, settle, size, useTheme } from '../theme';
import { useBeat, type MovingIcon } from '../ui/moving';
import { Txt } from '../ui/Txt';
import { WIDE } from './Dock';
import { itemAt, TabPeek, type PeekItem } from './TabPeek';

export type TabItem<T extends string> = { tab: T; name: Key; icon: MovingIcon };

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
const GIVE_UP_FAR = 96;    // out of the round button a thumb goes sideways in an arc
const MEANT = 12;          // dp sideways: less is a finger that only rested on the button
const PULL = 0.18;         // of a screen: how far it can be drawn past the last one
const OPEN_MS = 4_000;
const GONE_MS = 180;
const CELL = 84;
const UNLIT = 0.66;        // of a tab that is not the present one
const HEIGHT = WIDE;
const WORDS = 18;           // what a tab's name takes below its picture
/** What the compact bar takes from its corner upwards. */
export const CORNER = HEIGHT + size.space[2];

/** What a held finger does: nothing yet, choose from the list, slide along the bar, or nothing any more. */
const RESTS = 0, PEEKS = 1, SLIDES = 2, GAVE_UP = 3;

/**
 * Touch a tab to go there; draw along the bar, and the screens come along; or hold one to see what is behind it, slide up to
 * something there and let go. The round button in the corner can be drawn in the same way: it opens into
 * the bar in the middle, which is the same one for all screens. So only the screens move when one goes from one to another, and what a
 * finger aims at never runs away.
 */
export function TabBar<T extends string>({
  tabs, tab, compact, mirrored, dot, onChange, peek, onPeek,
}: Props<T>) {
  const theme = useTheme(compact);
  const drift = useDrift();
  const bottom = useLowerRoom();
  const { width: window, height: screen } = useWindowSize();
  const [isTouched, setTouched] = useState(false);   // the compact bar is open for a moment
  const [isGripped, setGripped] = useState(false);
  const isOpen = !compact || isTouched;
  const [held, setHeld] = useState<{ index: number; isOpen: boolean } | null>(null);

  const now = tabs.findIndex((item) => item.tab === tab);
  const last = tabs.length - 1;
  const whole = tabs.length * CELL;
  const margin = size.space[3];
  const middle = (window - whole) / 2;
  const corner = (mirrored ? margin : window - margin - whole) + drift.x;
  const low = Math.max(bottom, size.space[2]) + size.space[1];

  const front = useSharedValue(now + 1);
  const back = useSharedValue(now);
  const grown = useSharedValue(0);
  const over = useSharedValue(now);
  const doing = useSharedValue(RESTS);
  const item = useSharedValue(-1);
  const count = useSharedValue(0);
  const finger = useSharedValue(now);        // the cell it is over
  const behind = useSharedValue(0);          // how far the bubble still has to go to it
  const wasFolded = useSharedValue(false);

  const settleAt = (index: number) => {
    'worklet';
    const isForward = index > back.value;
    back.value = withSpring(index, settle(isForward ? pill.back : pill.front));
    front.value = withSpring(index + 1, settle(isForward ? pill.front : pill.back));
    page.value = withSpring(index, settle(pill.back));
  };
  useEffect(() => settleAt(now), [now]);
  const isNew = useRef(true);
  useEffect(() => {
    unfolded.value = isNew.current ? Number(isOpen) : withSpring(isOpen ? 1 : 0, settle(pill.back));
    isNew.current = false;
  }, [isOpen]);
  useEffect(() => () => {
    unfolded.value = 0;
  }, []);

  useEffect(() => {
    useTab.setState({ isBarOpen: compact && isTouched });
    return () => useTab.setState({ isBarOpen: false });
  }, [compact, isTouched]);

  const folds = useTab((tabs) => tabs.folds);
  useEffect(() => setTouched(false), [folds]);

  const isPeeking = held?.isOpen === true;
  useEffect(() => {
    if (!isTouched || isPeeking || isGripped) return undefined;
    const timer = setTimeout(() => setTouched(false), OPEN_MS);
    return () => clearTimeout(timer);
  }, [isTouched, isPeeking, isGripped, tab]);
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

  const cellAt = (x: number) => {
    'worklet';
    return (x - middle) / CELL - 0.5;
  };
  /** What is chosen is where the finger is, also while the bubble is still on its way there. */
  const aimAt = (x: number) => {
    'worklet';
    finger.value = cellAt(x);
    const under = Math.round(Math.min(last, Math.max(0, finger.value)));
    if (under === over.value) return;
    over.value = under;
    scheduleOnRN(haptic, 'tick');
  };
  const slide = (x: number) => {
    'worklet';
    over.value = now;
    aimAt(x);
    behind.value = back.value - finger.value;
    behind.value = withSpring(0, settle(pill.back));
    doing.value = SLIDES;
  };
  useAnimatedReaction(() => (doing.value === SLIDES ? finger.value + behind.value : null), (at) => {
    if (at === null) return;
    const inside = Math.min(last, Math.max(0, at));
    back.value = inside;
    front.value = inside + 1;
    // Past the end the screen resists, so that the finger feels where it is.
    page.value = inside + PULL * Math.max(-1, Math.min(1, at - inside));
  });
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
    else if (chosen === now && wasFolded.value) scheduleOnRN(setTouched, false);
    scheduleOnRN(setGripped, false);
    if (success && doing.value === PEEKS && item.value >= 0) scheduleOnRN(take, item.value);
    doing.value = RESTS;
  };

  /** Out of the round button, before React has heard of it. */
  const unfold = () => {
    'worklet';
    wasFolded.value = !isOpen;
    scheduleOnRN(setGripped, true);
    if (isOpen) return;
    unfolded.value = withSpring(1, settle(pill.back));
    scheduleOnRN(setTouched, true);
    scheduleOnRN(haptic, 'start');
  };
  const isGivenUp = (translationY: number) => {
    'worklet';
    return translationY < -(wasFolded.value ? GIVE_UP_FAR : GIVE_UP);
  };

  const drag = Gesture.Pan()
    .withTestId('tabs.drag')
    .enabled(!isPeeking)
    .activeOffsetX([-MEANT, MEANT])
    .onStart(({ absoluteX }) => {
      unfold();
      slide(absoluteX);
      grown.value = withSpring(1, settle(pill.front));
    })
    .onUpdate(({ absoluteX, translationY }) => {
      if (doing.value !== SLIDES) return;
      if (isGivenUp(translationY)) giveUp();
      else aimAt(absoluteX);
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
        scheduleOnRN(openPeek, Math.min(last, Math.max(0, Math.floor((absoluteX - middle) / CELL))));
      }
      unfold();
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
      if (isGivenUp(translationY)) giveUp();
      else if (doing.value === SLIDES) aimAt(absoluteX);
      else if (Math.abs(translationX) > MEANT) slide(absoluteX);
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
  // Folded it stands in the corner, open in the middle, and no screen has to move it. Its colours come from the slide itself.
  const place = useAnimatedStyle(() => {
    const folded = 1 - unfolded.value;
    const aside = (mirrored ? -1 : 1) * (margin + HEIGHT) * rested.value;     // with the dock, whose lowest part it is
    return { transform: [{ translateX: middle + (corner - middle + aside) * folded }, { translateY: drift.y * folded }] };
  });
  const card = useShaded('backgroundColor', 'card', true);
  const mark = useShaded('backgroundColor', 'text', true);
  // Folded, the bar is pushed out behind the edge of its frame and what is on it stays: nothing is ever laid out anew.
  const away = (mirrored ? -1 : 1) * (whole - HEIGHT);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateX: away * (1 - unfolded.value) }] }));
  const still = useAnimatedStyle(() => ({ transform: [{ translateX: -away * (1 - unfolded.value) }] }));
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
            {tabs.map(({ tab: one, name, icon }, index) => (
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
                <Tab index={index} at={back} icon={icon} label={t(name)} isOn={one === tab} way={one === tab ? button - (index + 0.5) * CELL : null}>
                  {(isOpen ? one === dot : one === tab && dot !== null) && (
                    <View testID={`dot.${one}`} style={[styles.dot, { backgroundColor: theme.warning }]} />
                  )}
                </Tab>
              </View>
            ))}
            </Animated.View>
          </Animated.View>
        </GestureDetector>
        </Animated.View>
      </Animated.View>
      {held && (
        <TabPeek items={items} isOpen={held.isOpen} from={middle + (held.index + 0.5) * CELL} onPad={compact}
          side={held.index === 0 ? 'left' : held.index === last ? 'right' : 'center'}
          bar={{ bottom: low, height: HEIGHT }} over={item} onClose={closePeek} />
      )}
    </>
  );
}

type TabProps = {
  index: number;
  icon: MovingIcon;
  label: string;
  isOn: boolean;
  at: SharedValue<number>;
  /** How far the picture on the round button goes from here; null: another tab is on it. */
  way: number | null;
  /** On its picture. */
  children: ReactNode;
};

/**
 * On a dark bar the bubble is light and what is on it dark, on a light bar the other way round. So there are two of everything, and one
 * fades into the other as far as the bubble has come. Its lines move when it becomes the present one.
 */
function Tab({ index, icon: Sign, label, isOn, at, way, children }: TabProps) {
  const { beat, play } = useBeat();
  const was = useRef(isOn);
  useEffect(() => {
    if (isOn && !was.current) play();
    was.current = isOn;
  }, [isOn, play]);
  const near = useDerivedValue(() => Math.max(0, 1 - Math.abs(index - at.value)));
  const isDark = useColorScheme() === 'dark';
  /** How light it is: the ground's darkness, turned round under the bubble. */
  const light = useDerivedValue(() => {
    const ground = isDark ? 1 : wordsDarkness(darkness(page.value, covered.value));
    const lit = near.value * unfolded.value;
    return ground * (1 - lit) + (1 - ground) * lit;
  });
  const lighter = useAnimatedStyle(() => ({ opacity: light.value }));
  const darker = useAnimatedStyle(() => ({ opacity: 1 - light.value }));
  const picture = useAnimatedStyle(() => {
    const folded = 1 - unfolded.value;
    const bright = UNLIT + (1 - UNLIT) * near.value;
    return {
      opacity: way === null ? bright * unfolded.value : bright + (1 - bright) * folded,
      transform: [{ translateX: (way ?? 0) * folded }, { translateY: way === null ? 0 : (WORDS / 2) * folded }],
    };
  });
  const word = useAnimatedStyle(() => ({ opacity: (UNLIT + (1 - UNLIT) * near.value) * unfolded.value }));
  return (
    <>
      {/* As one picture: its lines lie over each other, and would be darker there. */}
      <Animated.View needsOffscreenAlphaCompositing style={picture}>
        <Animated.View style={lighter}><Sign size={22} color={colors.dark.text} beat={beat} /></Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, darker]}><Sign size={22} color={colors.light.text} beat={beat} /></Animated.View>
        {children}
      </Animated.View>
      <Animated.View style={word}>
        <Animated.View style={lighter}><Txt role="small" numberOfLines={1} style={styles.light}>{label}</Txt></Animated.View>
        <Animated.View importantForAccessibility="no-hide-descendants" style={[styles.over, darker]}>
          <Txt role="small" numberOfLines={1} style={styles.dark}>{label}</Txt>
        </Animated.View>
      </Animated.View>
    </>
  );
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
  light: { color: colors.dark.text },
  dark: { color: colors.light.text, textAlign: 'center' },
  over: { position: 'absolute', left: -8, right: -8 },    // wider, or rounding would cut the word
  dot: { position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4 },
});
