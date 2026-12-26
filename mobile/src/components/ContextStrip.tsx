import Back from 'lucide-react-native/icons/arrow-left';
import TabBefore from 'lucide-react-native/icons/arrow-left-to-line';
import TabAfter from 'lucide-react-native/icons/arrow-right-to-line';
import Previous from 'lucide-react-native/icons/chevron-left';
import Next from 'lucide-react-native/icons/chevron-right';
import More from 'lucide-react-native/icons/ellipsis';
import Home from 'lucide-react-native/icons/house';
import Mouse from 'lucide-react-native/icons/mouse-pointer-2';
import New from 'lucide-react-native/icons/plus';
import Finger from 'lucide-react-native/icons/pointer';
import Turn from 'lucide-react-native/icons/rotate-cw-square';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import Phone from 'lucide-react-native/icons/smartphone';
import Recents from 'lucide-react-native/icons/square-stack';
import Close from 'lucide-react-native/icons/x';
import Enlarge from 'lucide-react-native/icons/zoom-in';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { haptic, send, setMode } from '../bridge';
import { t, type Key } from '../i18n';
import type { Place } from '../lib/fit';
import { offers } from '../lib/pcSystem';
import { useWindowSize } from '../lib/window';
import type { PcWindow, StripAct } from '../protocol';
import { useLink } from '../state/link';
import { pressGlass, setViewMode, useGlass, useView } from '../state/view';
import { colors, size } from '../theme';
import type { Icon } from '../ui/Button';
import { Txt } from '../ui/Txt';

/** C73: how long it stays after the last touch, and the first time, when all of it is new. */
const STAY_MS = 3_000;
const FIRST_MS = 8_000;
const CELL = 64;
/** What the buttons take at the side of a phone that lies. */
export const GUTTER = 88;

type ContextButton = { act: StripAct; name: Key; icon: Icon };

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
  /** How much of the corner belongs to the round buttons, in dp from the bottom. */
  corner: { width: number; height: number };
  mirrored: boolean;
  onAdjust: () => void;
};

/**
 * How the window is looked at, and buttons for its program: below on a phone that stands, at the side of one that lies.
 * It goes after a moment, and a round button brings it back.
 */
export function ContextStrip({ area, corner, mirrored, onAdjust }: Props) {
  const window = useView((view) => view.window);
  const { mobile, input } = useView((view) => view.mode);
  const isLarge = useGlass((glass) => glass.tenths > 10);
  const canTouch = useLink(({ state }) => offers(state, 'touch'));
  const canArrange = useLink(({ state }) => offers(state, 'arrange'));
  const { isHidden, show, touch, release } = useHide();
  const { width, height } = useWindowSize();
  const isUpright = height > width;

  const edge = mirrored ? 'left' : 'right';
  const beside = (mirrored ? area.x : width - area.x - area.width) + size.space[2];
  const side = isUpright ? beside : beside - GUTTER;
  const bottom = height - area.y - area.height + size.space[2];
  // Beside the round buttons on a phone that stands, above them on one that lies.
  const place = isUpright
    ? { bottom, [edge]: side + corner.width, maxWidth: area.width - corner.width - 2 * size.space[2] }
    : { bottom: bottom + corner.height, [edge]: side, maxHeight: area.height - corner.height - 2 * size.space[2], maxWidth: GUTTER - size.space[2] };
  if (isHidden) {
    return (
      <Animated.View entering={FadeIn} style={[styles.place, place]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('live.tools')} onPress={show} style={styles.round}>
          <More size={22} color={colors.pad.muted} />
        </Pressable>
      </Animated.View>
    );
  }
  const isTouch = input === 'touch';
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut} onTouchStart={touch} onTouchEnd={release} onTouchCancel={release}
      style={[styles.place, styles.strip, place]}>
      <ScrollView horizontal={isUpright} showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
        contentContainerStyle={isUpright ? styles.row : null}>
        {canTouch && (
          <Cell icon={isTouch ? Finger : Mouse} name={isTouch ? 'live.touch' : 'live.mouse'} says="live.as_touch" isOn={isTouch}
            onPress={() => setViewMode({ input: isTouch ? 'mouse' : 'touch' })} />
        )}
        {window?.resizable && canArrange && (
          <Cell icon={Phone} name="live.mobile" isOn={mobile} onPress={() => setViewMode({ mobile: !mobile })} />
        )}
        <Cell icon={Turn} name="live.turn" onPress={() => setMode({ orientation: isUpright ? 'landscape' : 'portrait' })} />
        <Cell icon={Enlarge} name="live.enlarge" isOn={isLarge} onPress={pressGlass} />
        <Cell icon={Sliders} name="live.adjust" onPress={onAdjust} />
        {contextButtons(window?.context ?? 'other').map(({ act, name, icon }) => (
          <Cell key={act} icon={icon} name={name} onPress={() => send({ t: 'strip', act })} />
        ))}
      </ScrollView>
    </Animated.View>
  );
}

type CellProps = {
  icon: Icon;
  name: Key;
  /** For a screen reader, where the word shows a state. */
  says?: Key;
  /** Only for a switch. */
  isOn?: boolean;
  onPress: () => void;
};

function Cell({ icon: Sign, name, says = name, isOn, onPress }: CellProps) {
  const isSwitch = isOn !== undefined;
  const press = () => {
    haptic('tick');
    onPress();
  };
  return (
    <Pressable accessibilityRole={isSwitch ? 'switch' : 'button'} accessibilityLabel={t(says)}
      accessibilityState={isSwitch ? { checked: isOn } : undefined} onPress={press}
      style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.6 : 1 }]}>
      <Sign size={20} color={isSwitch && !isOn ? colors.pad.muted : colors.pad.text} />
      <Txt role="small" onPad tone={isSwitch && !isOn ? 'muted' : 'text'} numberOfLines={1}>{t(name)}</Txt>
    </Pressable>
  );
}

/** Counts from the last touch, and not while a finger is on it. */
function useHide() {
  const [stay, setStay] = useState(FIRST_MS);    // 0: hidden
  const [isTouched, setTouched] = useState(false);
  useEffect(() => {
    if (stay === 0 || isTouched) return undefined;
    const timer = setTimeout(() => setStay(0), stay);
    return () => clearTimeout(timer);
  }, [stay, isTouched]);
  const show = () => setStay(STAY_MS);
  return {
    isHidden: stay === 0, show, touch: () => setTouched(true),
    release: () => {
      setTouched(false);
      show();
    },
  };
}

const styles = StyleSheet.create({
  place: { position: 'absolute' },
  strip: { borderRadius: size.card, overflow: 'hidden', backgroundColor: colors.pad.card },
  row: { flexDirection: 'row' },
  cell: {
    minWidth: CELL, height: 56, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: size.space[1],
  },
  round: {
    width: size.row, height: size.row, borderRadius: size.row / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.pad.card,
  },
});
