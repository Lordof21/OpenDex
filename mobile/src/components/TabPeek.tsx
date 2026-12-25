import Close from 'lucide-react-native/icons/x';
import { useEffect, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { t } from '../i18n';
import { useWindowSize } from '../lib/window';
import { size, useTheme } from '../theme';
import { Txt } from '../ui/Txt';

/** One thing behind a tab, that can be reached without going there first. */
export type PeekItem = { key: string; title: string; under?: string; lead: ReactNode; onPress: () => void };

export const MOST_ITEMS = 6;
const ROW = 52;
const GAP = 6;
const STEP = ROW + GAP;
const LATER_MS = 24;               // each one starts a little after the one below it
const OUT_MS = 140;
const CLOSE = 48;

/** Which item is at a height above the lower end of the list, in dp; -1 for none. The first one is the lowest. */
export function itemAt(above: number, count: number): number {
  'worklet';
  const index = Math.floor(above / STEP);
  return above >= 0 && index < count ? index : -1;
}

type Props = {
  items: readonly PeekItem[];
  /** False while it goes away. */
  isOpen: boolean;
  /** Where the held tab is: the items come out of it and go back into it. In dp from the left edge. */
  from: number;
  /** The side of the screen that they stand at. */
  side: 'left' | 'center' | 'right';
  /** The bar: its lower edge from the bottom of the screen, and its height. */
  bar: { bottom: number; height: number };
  onPad: boolean;
  /** The one under the finger that has not lifted yet. */
  over: SharedValue<number>;
  onClose: () => void;
};

/** What lies behind a tab, stacked over the bar with the first one next to the thumb. */
export function TabPeek({ items, isOpen, from, side, bar, onPad, over, onClose }: Props) {
  const theme = useTheme(onPad);
  const { width } = useWindowSize();
  const shade = useSharedValue(0);
  useEffect(() => {
    shade.value = withTiming(isOpen ? 1 : 0, { duration: isOpen ? 200 : OUT_MS });
  }, [isOpen, shade]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  const veil = useAnimatedStyle(() => ({ opacity: 0.72 * shade.value }));
  const cross = useAnimatedStyle(() => ({ opacity: shade.value, transform: [{ scale: 0.7 + 0.3 * shade.value }] }));
  const lowest = bar.bottom + bar.height + size.space[2];
  return (
    <View testID="peek" accessibilityViewIsModal pointerEvents={isOpen ? 'auto' : 'none'} style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }, veil]} />
      <Pressable accessibilityLabel={t('action.close')} accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
      {items.map((item, index) => (
        <Item key={item.key} item={item} index={index} isOpen={isOpen} over={over} onPad={onPad} side={side}
          bottom={lowest + index * STEP} aside={from - { left: size.space[3], center: width / 2, right: width - size.space[3] }[side]} />
      ))}
      <Animated.View pointerEvents="none"
        style={[styles.close, { backgroundColor: theme.card, left: from - CLOSE / 2, bottom: bar.bottom + (bar.height - CLOSE) / 2 }, cross]}>
        <Close size={22} color={theme.text} />
      </Animated.View>
    </View>
  );
}

type ItemProps = {
  item: PeekItem; index: number; isOpen: boolean; over: SharedValue<number>; onPad: boolean; side: Props['side'];
  bottom: number;
  /** How far the tab is from where the item stands, sideways. */
  aside: number;
};

function Item({ item, index, isOpen, over, onPad, side, bottom, aside }: ItemProps) {
  const theme = useTheme(onPad);
  const { width } = useWindowSize();
  const out = useSharedValue(0);
  useEffect(() => {
    out.value = isOpen
      ? withDelay(index * LATER_MS, withSpring(1, { duration: 360, dampingRatio: 0.78 }))
      : withTiming(0, { duration: OUT_MS });
  }, [isOpen, index, out]);
  const style = useAnimatedStyle(() => {
    const left = 1 - out.value;
    return {
      opacity: Math.min(1, out.value * 1.6),
      transform: [
        { translateX: aside * 0.35 * left }, { translateY: (index + 1) * STEP * 0.8 * left },
        { scale: (0.7 + 0.3 * out.value) * (over.value === index ? 1.04 : 1) },
      ],
    };
  });
  const held = useAnimatedStyle(() => ({ opacity: over.value === index ? 1 : 0 }));
  return (
    <Animated.View
      style={[styles.item, { bottom, maxWidth: width - 2 * size.space[3], transformOrigin: `${side} bottom` }, SIDES[side], style]}>
      <Pressable accessibilityRole="button" accessibilityLabel={item.under ? `${item.title}, ${item.under}` : item.title}
        onPress={item.onPress}
        style={({ pressed }) => [styles.pill, { backgroundColor: pressed ? theme.secondary : theme.card }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.secondary }, held]} />
        {item.lead}
        <View style={styles.words}>
          <Txt role="second" onPad={onPad} numberOfLines={1}>{item.title}</Txt>
          {item.under && <Txt role="small" tone="muted" onPad={onPad} numberOfLines={1}>{item.under}</Txt>}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const SIDES = StyleSheet.create({
  left: { left: size.space[3] },
  center: { alignSelf: 'center' },
  right: { right: size.space[3] },
});

const styles = StyleSheet.create({
  item: { position: 'absolute', height: ROW },
  pill: {
    height: ROW, flexDirection: 'row', alignItems: 'center', gap: size.space[1], overflow: 'hidden',
    paddingLeft: size.space[1], paddingRight: size.space[3], borderRadius: ROW / 2,
  },
  words: { flexShrink: 1 },
  close: {
    position: 'absolute', width: CLOSE, height: CLOSE, borderRadius: CLOSE / 2, alignItems: 'center', justifyContent: 'center',
  },
});
