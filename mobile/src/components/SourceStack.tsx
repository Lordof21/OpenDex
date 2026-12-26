import Computer from 'lucide-react-native/icons/monitor';
import More from 'lucide-react-native/icons/ellipsis';
import Playing from 'lucide-react-native/icons/audio-lines';
import Phone from 'lucide-react-native/icons/smartphone';
import { useEffect, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { send } from '../bridge';
import { t } from '../i18n';
import { BIG, ROW, type Stack } from '../lib/stack';
import type { Item, Kind } from '../state/media';
import { usePcStore } from '../state/pc';
import { colors, pill, settle, size } from '../theme';
import { Txt } from '../ui/Txt';
import { Bar, Resting } from './AdjustBlock';
import { AppIcon } from './AppIcon';
import { nameOf } from './VolumeNote';

const FEWEST_PIXELS = 120;          // the PC wants to be told also when no picture is asked for
const LATER_MS = 24;               // each one starts a little after the one above it
const OUT_MS = 180;
const COMES_FROM = -72;
const SMALL_ICON = 28;
const ICON = 40;

type Props = {
  /** False while it goes away. */
  isOpen: boolean;
  kind: Kind;
  items: readonly Item[];
  chosen: string | null;
  stack: Stack;
  /** The row under a finger that has not lifted yet. */
  aim: number | null;
  /** The fingers adjust, and the readout above them says the rest. */
  isAway: boolean;
  /** Counts up whenever the fingers began where the hand would cover the readout. */
  refused: number;
  said: string | null;
  /** A screen reader touches the rows itself. Otherwise the pad below feels the finger on them. */
  isSpoken: boolean;
  onPick: (row: number) => void;
};

/** Whose volume, or which video: all of them one below the other at the left, and the chosen one large. */
export function SourceStack({ isOpen, kind, items, chosen, stack, aim, isAway, refused, said, isSpoken, onPick }: Props) {
  const light = useSharedValue(1);
  useEffect(() => {
    if (refused > 0) light.value = withSequence(withTiming(0.3, { duration: 90 }), withTiming(1, { duration: 300 }));
  }, [refused, light]);
  useEffect(() => {
    light.value = withTiming(isAway ? 0 : 1, { duration: 120 });
  }, [isAway, light]);
  const seen = useAnimatedStyle(() => ({ opacity: light.value }));

  // The programs' icons come with the list of the windows.
  useEffect(() => {
    if (isOpen && usePcStore.getState().windows === null) send({ t: 'win.list', thumbs: false, w: FEWEST_PIXELS });
  }, [isOpen]);

  const { left, width, first, shown, hasMore, tops } = stack;
  const rows = items.slice(first, first + shown);
  return (
    <Animated.View testID="sources" importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'} pointerEvents={isSpoken && isOpen && !isAway ? 'box-none' : 'none'}
      style={[styles.stack, { left, width }, seen]}>
      {rows.map((item, row) => (
        <SourceRow key={item.id} isOpen={isOpen} kind={kind} item={item} row={row} top={tops[row]!} isChosen={item.id === chosen} aim={aim}
          said={item.id === chosen ? said : null} onPress={() => onPick(row)} />
      ))}
      {hasMore && (
        <Place key="more" isOpen={isOpen} row={shown} top={tops[shown]!} aim={aim}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('quick.sources')} onPress={() => onPick(shown)}
            style={[styles.small, styles.more]}>
            <More size={20} color={colors.pad.muted} />
            <Txt onPad role="second" tone="muted">{`+${items.length - shown}`}</Txt>
          </Pressable>
        </Place>
      )}
      {items.length === 0 && (
        <Place isOpen={isOpen} row={0} top={stack.tops[0] ?? 0} aim={null}>
          <View style={styles.small}><Txt onPad role="second" tone="muted">{said ?? t('quick.nothing')}</Txt></View>
        </Place>
      )}
    </Animated.View>
  );
}

type PlaceProps = { isOpen: boolean; row: number; top: number; aim: number | null; children: ReactNode };

/** Comes in from the side after the one above it, slides to its height, and grows under the finger. */
function Place({ isOpen, row, top, aim, children }: PlaceProps) {
  const come = useSharedValue(0);
  const y = useSharedValue(top);
  const held = useSharedValue(0);
  const rest = useSharedValue(1);
  useEffect(() => {
    come.value = isOpen ? withDelay(row * LATER_MS, withSpring(1, { duration: 400, dampingRatio: 0.78 }))
      : withTiming(0, { duration: OUT_MS });
  }, [isOpen, come]);
  useEffect(() => {
    y.value = withSpring(top, settle(pill.back));
  }, [top, y]);
  useEffect(() => {
    held.value = withSpring(aim === row ? 1 : 0, settle(pill.front));
    rest.value = withTiming(aim === null || aim === row ? 1 : 0.45, { duration: 120 });
  }, [aim, row, held, rest]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, come.value * 1.5) * rest.value,
    transform: [
      { translateX: COMES_FROM * (1 - come.value) + 8 * held.value }, { translateY: y.value },
      { scale: 0.8 + 0.2 * come.value + 0.05 * held.value },
    ],
  }));
  return <Animated.View style={[styles.place, style]}>{children}</Animated.View>;
}

type RowProps = {
  isOpen: boolean; kind: Kind; item: Item; row: number; top: number; isChosen: boolean; aim: number | null; said: string | null; onPress: () => void;
};

/** Small and large lie on each other, and one becomes the other. */
function SourceRow({ isOpen, kind, item, row, top, isChosen, aim, said, onPress }: RowProps) {
  const large = useSharedValue(isChosen ? 1 : 0);
  useEffect(() => {
    large.value = withSpring(isChosen ? 1 : 0, settle(pill.back));
  }, [isChosen, large]);
  const big = useAnimatedStyle(() => ({ opacity: large.value, transform: [{ scale: 0.8 + 0.2 * large.value }] }));
  const small = useAnimatedStyle(() => ({ opacity: 1 - large.value, transform: [{ scale: 1 + 0.15 * large.value }] }));
  const name = item.copy ? t('quick.copy', { name: item.name }) : nameOf(item);
  const level = kind === 'volume' && item.level !== null ? t('set.percent', { value: item.level }) : null;
  return (
    <Place isOpen={isOpen} row={row} top={top} aim={aim}>
      <Pressable accessibilityRole="radio" accessibilityLabel={level ? `${name}, ${level}` : name}
        accessibilityState={{ checked: isChosen }} onPress={onPress}>
        {isChosen ? (
          <Animated.View style={[styles.big, big]}>
            <View style={styles.head}>
              <SourceIcon item={item} wide={ICON} />
              <View style={styles.words}>
                <Txt onPad role="second" tone={said ? 'warning' : 'muted'} numberOfLines={2}
                  accessibilityLiveRegion={said ? 'polite' : 'none'}>{said ?? name}</Txt>
                <Resting kind={kind} source={item} isSeen={isOpen} />
              </View>
              {item.playing && <Playing size={18} color={colors.pad.connected} />}
            </View>
            <Bar kind={kind} source={item} />
          </Animated.View>
        ) : (
          <Animated.View style={[styles.small, small]}>
            <SourceIcon item={item} wide={SMALL_ICON} />
            <Txt onPad role="second" numberOfLines={1} style={styles.name}>{name}</Txt>
            {item.playing && <Playing size={16} color={colors.pad.connected} />}
            {level && <Txt onPad role="mono" tone="muted">{level}</Txt>}
          </Animated.View>
        )}
      </Pressable>
    </Place>
  );
}

const WHOLES = { 'pc:main': Computer, 'phone:media': Phone, 'phone:all': Phone } as const;
const PHONE_APP = 'phone:app:';

/** An app of the phone has its package in its name; a program of the PC is known by a window that it has open. */
function SourceIcon({ item, wide }: { item: Item; wide: number }) {
  const window = usePcStore((pc) => pc.windows?.find(({ app }) => app === item.name)?.id);
  const Whole = WHOLES[item.id as keyof typeof WHOLES];
  if (Whole) {
    return (
      <View style={[styles.whole, { width: wide, height: wide, borderRadius: wide / 4 }]}>
        <Whole size={wide * 0.55} color={colors.pad.text} />
      </View>
    );
  }
  const slot = `icon:${item.id.startsWith(PHONE_APP) ? item.id.slice(PHONE_APP.length) : window ?? ''}`;
  return <AppIcon onPad slot={slot} name={item.name} wide={wide} />;
}

const styles = StyleSheet.create({
  stack: { position: 'absolute', top: 0, bottom: 0 },
  place: { position: 'absolute', left: 0, right: 0, alignItems: 'flex-start', transformOrigin: 'left center' },
  small: {
    height: ROW, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: size.space[1], paddingLeft: 10,
    paddingRight: size.space[3], borderRadius: ROW / 2, backgroundColor: colors.pad.card, transformOrigin: 'left center',
  },
  name: { flexShrink: 1 },
  more: { paddingLeft: size.space[3] },
  big: {
    height: BIG, width: '100%', minWidth: 220, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: size.space[3],
    borderRadius: 28, backgroundColor: colors.pad.secondary, transformOrigin: 'left center',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: size.space[2] },
  words: { flex: 1 },
  whole: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.pad.line },
});
