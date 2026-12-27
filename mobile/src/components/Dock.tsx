import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle, useDerivedValue, useSharedValue, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { t, type Key } from '../i18n';
import { useDrift } from '../lib/drift';
import { CELL, dropShape, dropShift, GAP, WIDE } from '../lib/drop';
import { bar } from '../lib/shade';
import { useLowerRoom, useWindowSize } from '../lib/window';
import { useTab } from '../state/tab';
import { colors, OnPad, pill, settle, size } from '../theme';
import { useBeatOn, type MovingIcon } from '../ui/moving';

export { WIDE };
/** What is in the panels is made while nothing moves. To make it when it opens took the time of six frames. */
const READY_MS = 700;
/** The body gives a little when it has grown, and comes back without that. */
const GROWS = { duration: 460, dampingRatio: 0.82 } as const;

type Area = { id: string; x: number; y: number; w: number; h: number };
export type DockPlace = ReturnType<typeof useDock>;

/** From the corner upwards. The upper one is what a panel grows out of. */
const IDS = ['keyboard', 'adjust'] as const;

/**
 * Where the dock stands. `reserved`: the tabs' button is its lowest part. The pad itself feels the touch (`text` is its property
 * `buttons`), so that a finger that starts on one can still move the pointer.
 */
export function useDock({ mirrored, reserved }: { mirrored: boolean; reserved: number }) {
  const { width, height } = useWindowSize();
  const room = useLowerRoom();
  const { x: dx, y: dy } = useDrift();
  return useMemo(() => {
    const margin = size.space[3];
    const low = Math.max(room, size.space[2]) + size.space[1] - dy;
    const base = reserved > 0 ? WIDE : 0;
    const x = (mirrored ? margin : width - margin - WIDE) + dx;
    const areas: Area[] = IDS.map((id, index) => ({ id, x, y: height - low - base - (index + 1) * CELL, w: WIDE, h: CELL }));
    /** Where a panel stands that has grown out of it. */
    const corner = { bottom: low + base + (IDS.length - 1) * CELL + GAP, side: margin };
    return { mirrored, low, base, side: margin + (mirrored ? dx : -dx), corner, areas, text: JSON.stringify(areas) };
  }, [mirrored, reserved, width, height, room, dx, dy]);
}

export type DockCell = {
  id: string;
  name: Key;
  icon: MovingIcon;
  /** Without it this is only the picture: the pad below feels the finger. */
  onPress?: (() => void) | undefined;
  /** How often it has been pressed. */
  count: number;
};
/** A closed one is there and not seen, and its `node` stays as it was last. */
export type DockPanel = { key: string; isOpen: boolean; node: ReactNode };

type Props = {
  dock: DockPlace;
  cells: readonly DockCell[];
  panels: readonly DockPanel[];
  /** Drawn back into the tabs' button. */
  isFolded?: boolean;
  /** The fingers are at work and need the panel's place. */
  isAway?: boolean;
};

/**
 * One body with everything that a thumb needs. The upper button does not call a panel up beside it, it becomes the panel; and
 * when the tabs open, the body draws back into them. A single spring moves all the parts of each of those, so nothing waits
 * for anything else and it can turn round at any moment.
 */
export function Dock({ dock, cells, panels, isFolded = false, isAway = false }: Props) {
  const { mirrored, low, base, side } = dock;
  const { width, height } = useWindowSize();
  const isBarOpen = useTab((tabs) => tabs.isBarOpen);
  const isOpen = panels.some((panel) => panel.isOpen);
  // The body belongs to the one that was opened last, also on its way back. The others wait below it.
  const front = useRef<string | undefined>(undefined);
  front.current = panels.find((panel) => panel.isOpen)?.key ?? front.current;
  const isUp = useRef(false);
  const own = useSharedValue(1);           // it comes out of the tabs' button when it is first there
  const open = useSharedValue(0);
  const wide = useSharedValue(WIDE);
  const high = useSharedValue(WIDE);
  const light = useSharedValue(1);
  useEffect(() => {
    own.value = withSpring(isFolded ? 1 : 0, settle(pill.back));
  }, [isFolded, own]);
  useEffect(() => {
    if (isOpen) return;
    isUp.current = false;
    open.value = withSpring(0, settle(pill.back));
  }, [isOpen, open]);
  useEffect(() => {
    light.value = withTiming(isAway ? 0 : 1, { duration: 120 });
  }, [isAway, light]);
  /** Of the panel that is open: from one into another the same body changes its shape. */
  const onSize = (w: number, h: number) => {
    if (isUp.current) {
      wide.value = withSpring(w, GROWS);
      high.value = withSpring(h, GROWS);
      return;
    }
    isUp.current = true;
    wide.value = w;
    high.value = h;
    open.value = withSpring(1, GROWS);
  };

  const fold = useDerivedValue(() => (base > 0 ? Math.max(own.value, bar.value) : own.value));
  const whole = base + cells.length * CELL;
  // Pushed out behind the edge of its frame, so that no height has to be laid out anew.
  const body = useAnimatedStyle(() => {
    const seen = (base + (cells.length - open.value) * CELL) * (1 - fold.value);
    return { opacity: Math.max(0, 1 - 1.4 * fold.value), transform: [{ translateY: whole - seen }] };
  });
  const edge = mirrored ? 'left' : 'right';
  /** What is seen of the body, whichever panel is in it. Nothing is laid out while it moves. */
  const seen = useDerivedValue(() => dropShape(open.value, wide.value, high.value));
  const panel = useAnimatedStyle(() => {
    const on = open.value;
    return {
      opacity: (on < 0.01 ? 0 : 1) * light.value,
      transform: [{ translateY: dropShift(on) }],
    };
  });
  const room = width - 2 * size.space[3];
  const panelsAt = low + base + (cells.length - 1) * CELL;
  return (
    <OnPad.Provider value>
      <View pointerEvents="none" style={[styles.frame, { [edge]: side, bottom: low, height: whole }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.body, body]} />
      </View>
      {/* As large as a panel can become: Android gives a finger outside of a view's own box to what lies below it, and that is the pad or
          the picture, which keep it from all the rest. */}
      <Animated.View testID="dock.panels" pointerEvents={isOpen && !isAway ? 'box-none' : 'none'}
        style={[styles.panel, { [edge]: side, bottom: panelsAt, width: room, height: height - panelsAt }, panel]}>
        <Drop seen={seen} edge={edge} />
        {panels.map(({ key, ...one }) => (
          <Layer key={key} {...one} isFront={key === front.current} open={open} seen={seen} edge={edge} room={room} onSize={onSize} />
        ))}
      </Animated.View>
      {/* Over the panels: the sign comes back while the drop is still flowing into its place, and was hidden behind it until the end. */}
      {cells.map((cell, index) => (
        <Cell key={cell.id} cell={cell} index={index} fold={fold} open={index === cells.length - 1 ? open : null}
          isQuiet={isFolded || isBarOpen || isOpen && index === cells.length - 1}
          place={{ [edge]: side, bottom: low + base + index * CELL }} />
      ))}
    </OnPad.Provider>
  );
}

type CellProps = {
  cell: DockCell;
  index: number;
  fold: SharedValue<number>;
  /** Only for the one that becomes the panel. */
  open: SharedValue<number> | null;
  isQuiet: boolean;
  place: object;
};

function Cell({ cell: { id, name, icon: Sign, onPress, count }, index, fold, open, isQuiet, place }: CellProps) {
  const beat = useBeatOn(count);
  const down = useSharedValue(0);
  const press = (to: number) => () => {
    down.value = withSpring(to, settle(pill.front));
  };
  const style = useAnimatedStyle(() => {
    const on = open ? open.value : 0;
    return {
      opacity: Math.max(0, 1 - 1.8 * fold.value) * Math.max(0, 1 - 2.2 * on),
      transform: [
        { translateY: (index + 1) * CELL * 0.4 * fold.value - 0.5 * CELL * on },
        { scale: (1 - 0.3 * fold.value) * (1 + 0.25 * on) * (1 - 0.12 * down.value) },
      ],
    };
  });
  const sign = <Sign size={22} color={colors.pad.text} beat={beat} />;
  return (
    <Animated.View pointerEvents={isQuiet || !onPress ? 'none' : 'box-none'} importantForAccessibility={isQuiet ? 'no-hide-descendants' : 'auto'}
      style={[styles.cell, place, style]}>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t(name)} onPress={onPress} onPressIn={press(1)} onPressOut={press(0)}
          style={styles.touch}>
          {sign}
        </Pressable>
      ) : <View testID={`draws.pad.${id}`} style={styles.touch}>{sign}</View>}
    </Animated.View>
  );
}

type Seen = SharedValue<ReturnType<typeof dropShape>>;
/** What the plain parts are scaled from. They have no corners, so nothing shows of it. */
const PART = 100;

/** The ground of the panels, out of parts that are only moved and scaled: four round corners, two bars between them, and the neck. */
function Drop({ seen, edge }: { seen: Seen; edge: 'left' | 'right' }) {
  const away = edge === 'left' ? 1 : -1;
  const place = { [edge]: 0, bottom: 0, transformOrigin: `${edge} bottom` };
  const lying = useAnimatedStyle(() => {
    const { width, height, radius } = seen.value;
    return { transform: [{ translateY: -radius }, { scaleX: width / PART }, { scaleY: Math.max(0, height - 2 * radius) / PART }] };
  });
  const standing = useAnimatedStyle(() => {
    const { width, height, radius } = seen.value;
    return { transform: [{ translateX: away * radius }, { scaleX: Math.max(0, width - 2 * radius) / PART }, { scaleY: height / PART }] };
  });
  const neck = useAnimatedStyle(() => {
    const { width, low, height } = seen.value.neck;
    return { transform: [{ translateX: away * (WIDE - width) / 2 }, { translateY: -low }, { scaleX: width / PART }, { scaleY: height / PART }] };
  });
  return (
    <View testID="dock.drop" pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.part, place, neck]} />
      <Animated.View style={[styles.part, place, lying]} />
      <Animated.View style={[styles.part, place, standing]} />
      {[0, 1, 2, 3].map((corner) => (
        <Corner key={corner} seen={seen} place={place} away={corner % 2 ? away : 0} up={corner > 1 ? 1 : 0} />
      ))}
    </View>
  );
}

function Corner({ seen, place, away, up }: { seen: Seen; place: object; away: number; up: number }) {
  const style = useAnimatedStyle(() => {
    const { width, height, radius } = seen.value;
    return { transform: [
      { translateX: away * (width - 2 * radius) }, { translateY: -up * (height - 2 * radius) }, { scale: 2 * radius / WIDE },
    ] };
  });
  return <Animated.View style={[styles.corner, place, style]} />;
}

type LayerProps = {
  isOpen: boolean;
  isFront: boolean;
  node: ReactNode;
  open: SharedValue<number>;
  seen: Seen;
  edge: 'left' | 'right';
  room: number;
  onSize: (width: number, height: number) => void;
};

/** What is in the body. It has its own size from the beginning, and the body opens over it. */
function Layer({ isOpen, isFront, node, open, seen, edge, room, onSize }: LayerProps) {
  const last = useRef(node);
  const [isThere, setThere] = useState(isOpen);
  if (isOpen || !isThere) last.current = node;
  const measured = useRef<{ width: number; height: number } | null>(null);
  const here = useSharedValue(0);
  const own = useSharedValue({ width: WIDE, height: WIDE });
  useEffect(() => {
    here.value = withTiming(isOpen ? 1 : 0, { duration: isOpen ? 200 : 240 });
    if (isOpen) {
      setThere(true);
      if (measured.current) onSize(measured.current.width, measured.current.height);
      return undefined;
    }
    const timer = setTimeout(() => setThere(true), READY_MS);
    return () => clearTimeout(timer);
    // `onSize` is another function each time and always does the same.
  }, [isOpen, here]);
  const style = useAnimatedStyle(() => {
    // As large as the body allows, so that it goes with it all the way and never stands in an empty one, or beside it.
    const fits = Math.min(1.03, seen.value.width / own.value.width, seen.value.height / own.value.height);
    return { opacity: here.value * Math.min(1, Math.max(0, (open.value - 0.1) / 0.45)), transform: [{ scale: Math.max(0.2, fits) }] };
  });
  if (!isOpen && !isThere) return null;
  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    measured.current = layout;
    own.value = { width: layout.width, height: layout.height };
    if (isOpen) onSize(layout.width, layout.height);
  };
  return (
    <View pointerEvents={isOpen ? 'box-none' : 'none'} importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
      style={[styles.layer, { zIndex: Number(isFront), opacity: Number(isFront), [edge]: 0, width: room, alignItems: edge === 'left' ? 'flex-start' : 'flex-end' }]}>
      <View onLayout={onLayout}>
        <Animated.View style={[{ transformOrigin: `${edge} bottom` }, style]}>{last.current}</Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { position: 'absolute', width: WIDE, borderRadius: WIDE / 2, overflow: 'hidden' },
  body: { borderRadius: WIDE / 2, backgroundColor: colors.pad.card },
  cell: { position: 'absolute', width: WIDE, height: CELL },
  touch: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  panel: { position: 'absolute' },
  part: { position: 'absolute', width: PART, height: PART, backgroundColor: colors.pad.card },
  corner: { position: 'absolute', width: WIDE, height: WIDE, borderRadius: WIDE / 2, backgroundColor: colors.pad.card },
  layer: { position: 'absolute', bottom: 0 },
});
