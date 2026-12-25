import Keyboard from 'lucide-react-native/icons/keyboard';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import ArrowDown from 'lucide-react-native/icons/chevron-down';
import ArrowLeft from 'lucide-react-native/icons/chevron-left';
import ArrowRight from 'lucide-react-native/icons/chevron-right';
import ArrowUp from 'lucide-react-native/icons/chevron-up';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { send } from '../bridge';
import { t, type Key } from '../i18n';
import { useLowerRoom, useWindowSize } from '../lib/window';
import type { KeyName } from '../protocol';
import { currentTip, endTips, useTips, type PadTip } from '../state/tips';
import { colors, size } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Txt } from '../ui/Txt';

const BUTTON = 56;
const DRIFT = 3;                // dp
const DRIFT_MS = 60_000;

type PadButton = { id: string; name: Key; icon: Icon };
type Area = { id: string; x: number; y: number; w: number; h: number };

/** From the corner upwards. */
const BUTTONS: readonly PadButton[] = [
  { id: 'keyboard', name: 'pad.keyboard', icon: Keyboard }, { id: 'adjust', name: 'pad.adjust', icon: Sliders },
];

const TIPS: Record<PadTip, Key> = { move: 'tip.move', scroll: 'tip.scroll', keyboard: 'tip.keyboard', adjust: 'tip.adjust' };

const SCROLLS: readonly { key: KeyName; name: Key; icon: Icon }[] = [
  { key: 'pageup', name: 'pad.scroll_up', icon: ArrowUp }, { key: 'pagedown', name: 'pad.scroll_down', icon: ArrowDown },
  { key: 'left', name: 'pad.scroll_left', icon: ArrowLeft }, { key: 'right', name: 'pad.scroll_right', icon: ArrowRight },
];

/**
 * Where the buttons of the pad are, from the bottom corner upwards. `reserved` is what the tab button takes there. The
 * pad itself feels the touch (`text` is its property `buttons`), so that a finger that starts on one can still move
 * the pointer.
 */
export function useButtonAreas({ mirrored, reserved }: { mirrored: boolean; reserved: number }) {
  const { width, height } = useWindowSize();
  const bottom = useLowerRoom();
  const { x: dx, y: dy } = useDrift();
  return useMemo(() => {
    const x = (mirrored ? size.space[3] : width - size.space[3] - BUTTON) + dx;
    const lowest = height - Math.max(bottom, size.space[2]) - size.space[1] - reserved - BUTTON + dy;
    const areas: Area[] = BUTTONS.map(({ id }, index) => (
      { id, x, y: lowest - index * (BUTTON + size.space[2]), w: BUTTON, h: BUTTON }));
    const { y } = areas.at(-1)!;
    /** Of the uppermost one, from the bottom: what opens there grows upwards. */
    const corner = { bottom: height - y - BUTTON, side: size.space[3] };
    return { areas, corner, text: JSON.stringify(areas) };
  }, [mirrored, reserved, width, height, bottom, dx, dy]);
}

/** On a black screen that stays on for hours nothing may stand still. */
function useDrift() {
  const [at, setAt] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const any = () => Math.round((Math.random() * 2 - 1) * DRIFT);
    const timer = setInterval(() => setAt({ x: any(), y: any() }), DRIFT_MS);
    return () => clearInterval(timer);
  }, []);
  return at;
}

type Props = {
  areas: readonly Area[];
  /** A screen reader takes the fingers, so what the pad would feel has to be real buttons. */
  isSpoken: boolean;
  /** Quick adjust is open: its pill stands where its button was, and its readout where the tips are. */
  isAdjusting: boolean;
  onButton: (id: string) => void;
};

/** The few things that lie on the pad. */
export function PadChrome({ areas, isSpoken, isAdjusting, onButton }: Props) {
  return (
    <>
      {!isAdjusting && <TipLine />}
      {BUTTONS.map(({ id, name, icon }, index) => {
        const area = areas[index];
        return area && (
          <Swap key={id} isAway={isAdjusting && id === 'adjust'} x={area.x} y={area.y}>
            <Round name={name} icon={icon} onPress={isSpoken ? () => onButton(id) : undefined} />
          </Swap>
        );
      })}
      {isSpoken && (
        <View style={styles.scrolls}>
          {SCROLLS.map(({ key, name, icon }) => (
            <Round key={key} name={name} icon={icon} onPress={() => send({ t: 'key', key, mods: [] })} />
          ))}
        </View>
      )}
    </>
  );
}

/** Shrinks into its corner while something else grows out of it, and comes back when that is done. */
function Swap({ isAway, x, y, children }: { isAway: boolean; x: number; y: number; children: ReactNode }) {
  const here = useSharedValue(isAway ? 0 : 1);
  useEffect(() => {
    here.value = isAway ? withTiming(0, { duration: 140 }) : withDelay(90, withSpring(1, { duration: 360, dampingRatio: 0.75 }));
  }, [isAway, here]);
  const style = useAnimatedStyle(() => (
    { opacity: Math.min(1, Math.max(0, here.value)), transform: [{ scale: 0.6 + 0.4 * here.value }] }));
  return (
    <Animated.View pointerEvents={isAway ? 'none' : 'box-none'} importantForAccessibility={isAway ? 'no-hide-descendants' : 'auto'}
      style={[{ position: 'absolute', left: x, top: y }, style]}>
      {children}
    </Animated.View>
  );
}

type RoundProps = { name: Key; icon: Icon; x?: number; y?: number; onPress: (() => void) | undefined };

/** A button as the pad's own, or without `onPress` only its picture. */
export function Round({ name, icon: Sign, x, y, onPress }: RoundProps) {
  const place = x === undefined || y === undefined ? null : ({ position: 'absolute', left: x, top: y } as const);
  const sign = <Sign size={22} color={colors.pad.muted} />;
  if (!onPress) return <View pointerEvents="none" testID={`draws.${name}`} style={[styles.round, place]}>{sign}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t(name)} onPress={onPress} style={[styles.round, place]}>
      {sign}
    </Pressable>
  );
}

/** One sentence at a time, below the pill. It goes when the user has done what it says. */
function TipLine() {
  const tip = useTips(currentTip);
  const { top } = useSafeAreaInsets();
  if (tip === null) return null;
  return (
    <Animated.View key={tip} entering={FadeIn} exiting={FadeOut.duration(400)} pointerEvents="box-none"
      style={[styles.tip, { top: top + 64 }]}>
      <Txt onPad tone="muted" pointerEvents="none" accessibilityLiveRegion="polite" style={styles.words}>
        {t(TIPS[tip])}
      </Txt>
      <Button onPad small kind="ghost" label={t('tip.skip')} onPress={() => endTips()} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tip: {
    position: 'absolute', left: size.space[4], right: size.space[2], flexDirection: 'row', alignItems: 'center',
    gap: size.space[1],
  },
  words: { flex: 1, textAlign: 'center' },
  round: {
    width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.pad.card,
  },
  scrolls: { position: 'absolute', left: size.space[3], top: '40%', flexDirection: 'row', flexWrap: 'wrap', gap: size.space[1] },
});
