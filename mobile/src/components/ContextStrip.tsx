import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { haptic, send, setMode } from '../bridge';
import { t, type Key } from '../i18n';
import type { Place } from '../lib/fit';
import { offers } from '../lib/pcSystem';
import { useWindowSize } from '../lib/window';
import type { PcWindow, StripAct } from '../protocol';
import { useLink } from '../state/link';
import { pressGlass, setViewMode, useGlass, useView } from '../state/view';
import { pill, settle, size, useTheme } from '../theme';
import {
  Back, Close, Enlarge, Finger, Home, Mouse, New, Next, Phone, Previous, Recents, Sliders, TabAfter, TabBefore, Turning, useBeat,
  type MovingIcon,
} from '../ui/moving';
import { Lit } from '../ui/Lit';
import { Txt } from '../ui/Txt';

/** C73: how long it stays after the last touch, and the first time, when all of it is new. */
const STAY_MS = 3_000;
const FIRST_MS = 8_000;
const CELL = 76;
const SMALLEST = 56;
const PAD = size.space[0];
/** What the buttons take at the side of a phone that lies. */
export const GUTTER = 88;

type ContextButton = { act: StripAct; name: Key; icon: MovingIcon };

/** What helps with the program in the picture. The PC knows which key each of them is. */
export function contextButtons(context: PcWindow['context']): readonly ContextButton[] {
  switch (context) {
    case 'slides':
      return [{ act: 'prev', name: 'live.prev', icon: Previous }, { act: 'next', name: 'live.next', icon: Next }];
    case 'browser':
      return [
        { act: 'tab_prev', name: 'live.tab_prev', icon: TabBefore }, { act: 'tab_next', name: 'live.tab_next', icon: TabAfter },
        { act: 'tab_new', name: 'live.tab_new', icon: New }, { act: 'tab_close', name: 'live.tab_close', icon: Close },
      ];
    case 'opendex':
      return [
        { act: 'back', name: 'live.back', icon: Back }, { act: 'home', name: 'live.home', icon: Home },
        { act: 'recents', name: 'live.recents', icon: Recents },
      ];
    case 'other':
      return [];
  }
}

type Props = {
  /** What the picture may use of the screen. */
  area: Place;
  /** Where it begins, in dp from the bottom of the screen. */
  bottom: number;
  onAdjust: () => void;
};

/**
 * What the dock of a live picture becomes: how the window is looked at, next to the thumb, and above that the buttons for its
 * program. In two rows on a phone that stands, one below the other at the side of one that lies.
 */
export function Tools({ area, bottom, onAdjust }: Props) {
  const window = useView((view) => view.window);
  const { mobile, input } = useView((view) => view.mode);
  const isLarge = useGlass((glass) => glass.tenths > 10);
  const canTouch = useLink(({ state }) => offers(state, 'touch'));
  const canArrange = useLink(({ state }) => offers(state, 'arrange'));
  const { width, height } = useWindowSize();
  const { line } = useTheme();
  const isUpright = height > width;
  const isTouch = input === 'touch';
  const own = contextButtons(window?.context ?? 'other');
  const canBeMobile = window?.resizable === true && canArrange;

  const count = Math.max(own.length, 3 + Number(canTouch) + Number(canBeMobile));
  const wide = isUpright
    ? Math.max(SMALLEST, Math.min(CELL, Math.floor((width - 2 * size.space[3] - 2 * PAD) / count))) : GUTTER - size.space[3] - 2 * PAD;
  const row = isUpright ? styles.row : null;
  return (
    <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: height - bottom - area.y - size.space[2] }} contentContainerStyle={styles.all}>
      {own.length > 0 && (
        <View style={[row, styles.own, { borderBottomColor: line }]}>
          {own.map(({ act, name, icon }) => <Cell key={act} wide={wide} icon={icon} name={name} onPress={() => send({ t: 'strip', act })} />)}
        </View>
      )}
      <View style={row}>
        {canTouch && (
          <Cell wide={wide} icon={isTouch ? Finger : Mouse} name={isTouch ? 'live.touch' : 'live.mouse'} says="live.as_touch" isOn={isTouch}
            onPress={() => setViewMode({ input: isTouch ? 'mouse' : 'touch' })} />
        )}
        {canBeMobile && <Cell wide={wide} icon={Phone} name="live.mobile" isOn={mobile} onPress={() => setViewMode({ mobile: !mobile })} />}
        <Cell wide={wide} icon={Turning} name="live.turn" onPress={() => setMode({ orientation: isUpright ? 'landscape' : 'portrait' })} />
        <Cell wide={wide} icon={Enlarge} name="live.enlarge" isOn={isLarge} onPress={pressGlass} />
        <Cell wide={wide} icon={Sliders} name="live.adjust" onPress={onAdjust} />
      </View>
    </ScrollView>
  );
}

type CellProps = {
  icon: MovingIcon;
  name: Key;
  wide: number;
  /** For a screen reader, where the word shows a state. */
  says?: Key;
  /** Only for a switch. */
  isOn?: boolean;
  onPress: () => void;
};

/** Its picture moves with the touch. A switch that is on is light with a dark picture. */
function Cell({ icon: Sign, name, wide, says = name, isOn, onPress }: CellProps) {
  const theme = useTheme();
  const { beat, play } = useBeat();
  const isSwitch = isOn !== undefined;
  const down = useSharedValue(0);
  const lit = useSharedValue(isOn ? 1 : 0);
  useEffect(() => {
    lit.value = withSpring(isOn ? 1 : 0, { duration: 340, dampingRatio: 0.8 });
  }, [isOn, lit]);
  const give = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.1 * down.value }] }));
  const mark = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, lit.value)), transform: [{ scale: 0.6 + 0.4 * lit.value }] }));
  const move = (to: number) => () => {
    down.value = withSpring(to, settle(pill.front));
  };
  const face = (tone: 'text' | 'onText') => (
    <View style={styles.face}>
      <Sign size={22} color={theme[tone]} beat={beat} />
      <Txt role="small" tone={tone} numberOfLines={2} style={styles.word}>{t(name)}</Txt>
    </View>
  );
  const press = () => {
    haptic('tick');
    play();
    onPress();
  };
  return (
    <Pressable accessibilityRole={isSwitch ? 'switch' : 'button'} accessibilityLabel={t(says)}
      accessibilityState={isSwitch ? { checked: isOn } : undefined} onPress={press} onPressIn={move(1)} onPressOut={move(0)} style={{ width: wide }}>
      <Animated.View style={[styles.cell, give]}>
        {isSwitch && <Animated.View style={[StyleSheet.absoluteFill, styles.mark, { backgroundColor: theme.text }, mark]} />}
        {isSwitch ? <Lit lit={lit} off={face('text')} on={face('onText')} /> : face('text')}
      </Animated.View>
    </Pressable>
  );
}

/** Goes a while after the last touch, but not under a finger. */
export function useTools() {
  const [stay, setStay] = useState(0);    // 0: hidden
  const [touched, setTouched] = useState(0);
  const [isHeld, setHeld] = useState(false);
  useEffect(() => {
    if (stay === 0 || isHeld) return undefined;
    const timer = setTimeout(() => setStay(0), stay);
    return () => clearTimeout(timer);
  }, [stay, touched, isHeld]);
  const show = () => {
    setStay(STAY_MS);
    setTouched((times) => times + 1);
  };
  const begin = useCallback(() => {
    setStay(FIRST_MS);
    setTouched((times) => times + 1);
  }, []);
  return {
    isOpen: stay > 0,
    /** A picture has been opened. */
    begin,
    show,
    hide: () => setStay(0),
    /** For the view around it. */
    touches: {
      onTouchStart: () => setHeld(true),
      onTouchEnd: () => {
        setHeld(false);
        setStay((now) => (now === 0 ? 0 : STAY_MS));    // the touch itself may have closed it
      },
      onTouchCancel: () => setHeld(false),
    },
  };
}

const styles = StyleSheet.create({
  all: { padding: PAD },
  row: { flexDirection: 'row', justifyContent: 'space-around' },
  own: { marginBottom: PAD, paddingBottom: PAD, borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { minHeight: 60, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2, paddingVertical: size.space[0] },
  face: { alignItems: 'center', gap: 2 },
  mark: { borderRadius: 24 },
  word: { textAlign: 'center' },
});
