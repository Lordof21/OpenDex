import Check from 'lucide-react-native/icons/check';
import SkipBack from 'lucide-react-native/icons/skip-back';
import SkipForward from 'lucide-react-native/icons/skip-forward';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BackHandler, Pressable, StyleSheet, View, type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedProps, useAnimatedStyle, useEvent, useSharedValue, withDelay, withSpring, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { useShallow } from 'zustand/react/shallow';
import { request } from '../bridge';
import { t } from '../i18n';
import { useWindowSize } from '../lib/window';
import type { Adjusted } from '../native/PadViewNativeComponent';
import type { Reason } from '../protocol';
import {
  adjusted, chosen, closeQuick, hold, listOf, livePosition, movable, openQuick, pick, setQuick, setWhere, showList, shownKind, takeBack,
  useMedia, type Item, type Kind,
} from '../state/media';
import { count } from '../state/tips';
import { pill, settle, size, useTheme } from '../theme';
import { PlayPause } from '../ui/moving';
import { Txt } from '../ui/Txt';
import { useWork } from './actions';
import { rowsFor, stackOf, type Stack } from '../lib/stack';
import { AppIcon } from './AppIcon';
import { AdjustBlock, CancelPill, useMillimetres, type Readout } from './AdjustBlock';
import { SourceStack } from './SourceStack';

const CLOSE_MS = 8_000;
const RING_MS = 3_000;           // the last of them can be seen running out
const TOP_MM = 14;                // the list of the sources, on a phone that stands and on one that lies
const TOP_SIDE_MM = 4;
const READY_MS = 900;            // after the panel of the dock (Dock.tsx), so that the two do not come in one frame
const PILL_ROWS = 2;             // the choices and the player; a third one where a sound can be moved
const ABOVE_DP = 12;             // the way out stays that far above the system's area

type Options = {
  /** The pad works and nothing lies over it. */
  isUsable: boolean;
  /** A screen reader needs its time: then only the user closes it. */
  isSpoken: boolean;
  /** Where the view that feels the fingers begins, in dp. */
  origin?: { x: number; y: number };
  /** Where the button is out of which it opens, in dp from the bottom and from that side. */
  corner: { bottom: number; side: number };
};

const TOP = { x: 0, y: 0 };

export type Quick = ReturnType<typeof useQuickAdjust>;

/**
 * Quick adjust: fingers on the pad turn a volume or wind a video. The pad does the sums and speaks to the PC; here
 * is what it adjusts (`adjust`, a property of the pad), what comes back for the eye (`readout`), and when it ends.
 */
export function useQuickAdjust({ isUsable, isSpoken, corner, origin = TOP }: Options) {
  // The pad and the live picture both have it, and it is open on the one that can be used.
  const kind = useMedia((media) => (isUsable ? shownKind(media) : null));
  const isOpen = kind !== null;
  // Also while it is closed: what is there already need not be made in the moment in which it opens.
  const about = useRef<Kind>('volume');
  if (kind !== null) about.current = kind;
  const source = useMedia(chosen(about.current));
  const items = useMedia(useShallow(listOf(about.current)));
  const isListOpen = useMedia((media) => media.isListOpen);
  const [aim, setAim] = useState<number | null>(null);      // the row under a finger that has not lifted
  const place = items.findIndex((item) => item.id === source?.id);
  const canMove = useMedia((media) => movable(about.current)(media) !== null);
  const stack = useStack(items.length, place, corner.bottom + (canMove ? size.row : 0));
  const rows = useRef<Rows>({ ids: [], hasMore: false });
  rows.current = { ids: items.slice(stack.first, stack.first + stack.shown).map(({ id }) => id), hasMore: stack.hasMore };
  const floor = useFloor();
  const work = useWork();
  const readout = useReadout();
  const [isSliding, setSliding] = useState(false);
  const [refused, setRefused] = useState(0);
  const [touched, setTouched] = useState(0);
  const hasAdjusted = useRef(false);

  /** What the pad has said, but for the numbers in between. Rebuilt never, so it looks everything up. */
  const onPhase = useCallback((phase: string, value: number, at: number) => {
    const media = useMedia.getState();
    const now = shownKind(media);
    if (now === null) return;
    switch (phase) {
      case 'start':
        hold(true);
        setSliding(true);
        return;
      case 'refused':
        setRefused((times) => times + 1);
        break;
      case 'source_open':
        hold(true);           // the list stands still under the finger
        setAim(at);
        return;
      case 'source':
        setAim(at);
        return;
      case 'source_end':
      case 'source_cancel': {
        if (phase === 'source_end') choose(now, rows.current, at);
        hold(false);
        setAim(null);
        break;
      }
      case 'source_tap':
        choose(now, rows.current, at);
        break;
      case 'end':
      case 'nothing': {
        const src = chosen(now)(media)?.id;
        hold(false);
        setSliding(false);
        if (phase === 'end' && src !== undefined) {
          hasAdjusted.current = true;
          adjusted(now, src, value);
        }
        break;
      }
      default:
        return;
    }
    setTouched((times) => times + 1);
  }, []);
  const onAdjust = useEvent<NativeSyntheticEvent<Adjusted>>((event) => {
    'worklet';
    readout.value.value = event.value;
    readout.delta.value = event.delta;
    readout.tier.value = event.tier;
    readout.placement.value = event.placement;
    readout.out.value = event.out;
    if (event.phase === 'cancel_in' || event.phase === 'cancel_out') readout.isOut.value = event.phase === 'cancel_in';
    else if (event.phase === 'start') readout.isOut.value = false;
    if (event.phase !== 'move') scheduleOnRN(onPhase, event.phase, event.value, event.source);
  }, ['onAdjust']);

  useEffect(() => {
    if (!isUsable) closeQuick();
  }, [isUsable]);
  useEffect(() => {
    if (!isOpen) return undefined;
    hasAdjusted.current = false;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeQuick();
      return true;
    });
    return () => {
      back.remove();
      setSliding(false);
      setAim(null);
      if (!hasAdjusted.current) count('adjust_unused');
    };
  }, [isOpen]);
  const ring = useAutoClose(isOpen && !isSliding && aim === null && !isListOpen && !isSpoken, touched);

  const adjust = useMemo(
    () => (kind === null || source === null ? '' : targetOf(kind, source, {
      floor: floor - origin.y, source: place - stack.first,
      rows: isSpoken || items.length < 2 ? undefined : rowsFor(stack, place, origin),
    })), [kind, source, place, stack, items.length, floor, isSpoken, origin.x, origin.y]);
  return {
    /** The fingers are at work, and the way out or the list needs the panel's place. */
    isAway: isSliding || aim !== null,
    isUsable, about: about.current, kind, source, items, stack, aim, isSpoken, isSliding, refused, said: work.said, readout, ring, adjust, onAdjust,
    open: openQuick,
    touch: () => setTouched((times) => times + 1),
    run: work.run,
    /** A row of the list, for a screen reader. */
    pick: (row: number) => {
      if (kind !== null) choose(kind, rows.current, row);
      setTouched((times) => times + 1);
    },
    /** The PC said no to what the fingers wanted. */
    refuse: (reason: Reason) => {
      takeBack();
      work.fail(reason);
    },
    /** A tap or a swipe from the side means that the user is done. The pad does not click with it. */
    noteGesture: (name: string) => {
      if (isOpen && (name === 'adjust_tap' || name === 'adjust_back')) closeQuick();
    },
  };
}

/** What the rows stand for, from the first one down; one more, if there is, for those that found no room. */
type Rows = { ids: readonly string[]; hasMore: boolean };

function choose(kind: Kind, { ids, hasMore }: Rows, row: number): void {
  const id = ids[row];
  if (id !== undefined) pick(kind, id);
  else if (hasMore) showList(true);
}

/** Down to the pill in the other corner on a phone that stands; on one that lies the two are beside each other. */
function useStack(count: number, chosen: number, corner: number): Stack {
  const { width, height } = useWindowSize();
  const { bottom, left } = useSafeAreaInsets();
  const { down } = useMillimetres();
  return useMemo(() => {
    const isUpright = height >= width;
    return stackOf(count, chosen, {
      left: left + size.space[3], width: width * (isUpright ? 0.74 : 0.4), top: down(isUpright ? TOP_MM : TOP_SIDE_MM),
      bottom: isUpright ? height - corner - PILL_ROWS * size.row - 2 * size.space[0] - size.space[2] : height - bottom - size.space[2],
    });
  }, [count, chosen, corner, width, height, bottom, left, down]);
}

/** For QuickAdjust.java. A place that nobody knows, or that cannot be changed, is left out. */
function targetOf(kind: Kind, item: Item, list: { floor: number; source: number; rows: object | undefined }): string {
  const { id, level, video, playing } = item;
  const about = { src: id, ...list };
  if (kind === 'volume') return JSON.stringify({ kind, level: level ?? undefined, ...about });
  if (video?.arrows) return JSON.stringify({ kind: 'arrows', ...about });
  const pos = video?.seekable ? livePosition(item) : null;
  return JSON.stringify({ kind, pos: pos ?? undefined, len: video?.len ?? undefined, playing, ...about });
}

/** Down to where the fingers can rest, in dp from the top. */
function useFloor(): number {
  const { height } = useWindowSize();
  const { bottom } = useSafeAreaInsets();
  return Math.round(height - bottom - ABOVE_DP);
}

/** They change with every frame of a slide, so React never sees them. */
function useReadout(): Readout {
  const value = useSharedValue(0);
  const delta = useSharedValue(0);
  const tier = useSharedValue(1);
  const placement = useSharedValue(0);
  const out = useSharedValue(-1);
  const isOut = useSharedValue(false);
  return useMemo(() => ({ value, delta, tier, placement, out, isOut }), [value, delta, tier, placement, out, isOut]);
}

/** Closes when nothing has been touched for a while. Returns how much of its last seconds is left, 1 to 0. */
function useAutoClose(isCounting: boolean, touched: number): SharedValue<number> {
  const left = useSharedValue(1);
  useEffect(() => {
    left.value = 1;
    if (!isCounting) return undefined;
    left.value = withDelay(CLOSE_MS - RING_MS, withTiming(0, { duration: RING_MS, easing: Easing.linear }));
    const timer = setTimeout(closeQuick, CLOSE_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimation(left);
    };
  }, [isCounting, touched, left]);
  return left;
}

/** What it adjusts and how far. The dock has the choices. It is there before it opens, and not seen. */
export function QuickAdjust({ quick }: { quick: Quick }) {
  const isOpen = quick.kind !== null;
  const [isThere, setThere] = useState(isOpen);
  useEffect(() => {
    if (isOpen) {
      setThere(true);
      return undefined;
    }
    const timer = setTimeout(() => setThere(true), READY_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);
  const { about: kind, source, aim, isSliding, readout } = quick;
  if (!isOpen && !(isThere && quick.isUsable)) return null;
  return (
    <>
      <SourceStack isOpen={isOpen} kind={kind} items={quick.items} chosen={source?.id ?? null} stack={quick.stack} aim={aim} isAway={isSliding}
        refused={quick.refused} said={quick.said} isSpoken={quick.isSpoken} onPick={quick.pick} />
      {isOpen && isSliding && source && <AdjustBlock kind={kind} source={source} readout={readout} />}
      {isOpen && isSliding && kind === 'video' && <CancelPill readout={readout} />}
    </>
  );
}

/** What the dock becomes: which of the two, the way out, and the three buttons that need no slide. */
export function AdjustPanel({ quick }: { quick: Quick }) {
  const video = useMedia(chosen('video'));
  const sound = useMedia(movable(quick.about));
  const choose = (next: Kind) => {
    setQuick(next);
    quick.touch();
  };
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Choice label={t('quick.volume')} isOn={quick.about === 'volume'} onPress={() => choose('volume')} />
          {video && <Choice label={t('quick.video')} isOn={quick.about === 'video'} onPress={() => choose('video')} />}
        </View>
        <Give label={t('quick.done')} onPress={closeQuick} style={[styles.choice, styles.done]}>
          <Ring left={quick.ring} />
          <Txt role="second">{t('quick.done')}</Txt>
        </Give>
      </View>
      {video && <Player video={video} quick={quick} />}
      {sound && <Where sound={sound} quick={quick} />}
    </View>
  );
}

const PLACES = [['pc', 'quick.on_dex'], ['phone', 'quick.phone'], ['both', 'quick.on_both']] as const;

/** Where the sound of an app of the phone comes out. The icon says whose. */
function Where({ sound: { id: src, name, where }, quick: { run, touch } }: { sound: Item; quick: Quick }) {
  const go = (to: NonNullable<Item['where']>) => {
    touch();
    if (to === where || where === undefined) return;
    setWhere(src, to);
    void run(() => request({ t: 'media', src, act: 'route', to }).catch((error: unknown) => {
      setWhere(src, where);
      throw error;
    }));
  };
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t('quick.where', { name })} testID="where" style={styles.row}>
      <AppIcon slot={`icon:${src.slice(PHONE_APP.length)}`} name={name} wide={28} />
      {PLACES.map(([place, label]) => <Choice key={place} label={t(label)} isOn={where === place} onPress={() => go(place)} />)}
    </View>
  );
}

type GiveProps = { label: string; disabled?: boolean; onPress: () => void; style: object; children: ReactNode };

/** A button that gives way under the finger. */
function Give({ label, disabled = false, onPress, style, children }: GiveProps) {
  const down = useSharedValue(0);
  const give = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.12 * down.value }] }));
  const move = (to: number) => () => {
    down.value = withSpring(to, settle(pill.front));
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} onPressIn={move(1)} onPressOut={move(0)} style={disabled && styles.off}>
      <Animated.View style={[style, give]}>{children}</Animated.View>
    </Pressable>
  );
}

function Choice({ label, isOn, onPress }: { label: string; isOn: boolean; onPress: () => void }) {
  const theme = useTheme();
  const lit = useSharedValue(isOn ? 1 : 0);
  useEffect(() => {
    lit.value = withSpring(isOn ? 1 : 0, { duration: 300, dampingRatio: 0.85 });
  }, [isOn, lit]);
  const mark = useAnimatedStyle(() => ({ opacity: lit.value, transform: [{ scale: 0.7 + 0.3 * lit.value }] }));
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: isOn }} onPress={onPress}
      style={styles.choice}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.chosen, { backgroundColor: theme.text }, mark]} />
      <Txt role="second" tone={isOn ? 'onText' : 'text'}>{label}</Txt>
    </Pressable>
  );
}

const PHONE_APP = 'phone:app:';
const JUMP = 10_000;
const BACK = -10_000;

/** What needs no slide. They are for the video, also while the fingers turn the volume. A player with other tracks has two more. */
function Player({ video: { id: src, playing, video }, quick: { run, touch } }: { video: Item; quick: Quick }) {
  const ask = (work: () => Promise<void>) => () => {
    touch();
    void run(work);
  };
  const jump = (by: typeof JUMP | typeof BACK) => ask(() => request({ t: 'media', src, act: 'jump', by }));
  const theme = useTheme();
  const track = (act: 'prev' | 'next', Sign: typeof SkipBack) => (
    <Give label={t(`quick.${act}`)} disabled={!video?.[act]} onPress={ask(() => request({ t: 'media', src, act }))} style={styles.tight}>
      <Sign size={20} color={theme.text} fill={theme.text} />
    </Give>
  );
  const hasTracks = Boolean(video?.prev || video?.next);
  const step = hasTracks ? styles.tight : styles.choice;
  return (
    <View style={[styles.row, styles.player]}>
      {hasTracks && track('prev', SkipBack)}
      <Give label={t('quick.back')} disabled={!video?.seekable} onPress={jump(BACK)} style={step}><Txt role="second">-10</Txt></Give>
      <Give label={t(playing ? 'quick.pause' : 'quick.play')} style={step}
        onPress={ask(() => request({ t: 'media', src, act: 'toggle' }))}>
        <PlayPause size={20} color={theme.text} playing={playing} />
      </Give>
      <Give label={t('quick.forward')} disabled={!video?.seekable} onPress={jump(JUMP)} style={step}><Txt role="second">+10</Txt></Give>
      {hasTracks && track('next', SkipForward)}
    </View>
  );
}

const RADIUS = 9;
const AROUND = 2 * Math.PI * RADIUS;
const Arc = Animated.createAnimatedComponent(Circle);

/** Runs out before it closes by itself. */
function Ring({ left }: { left: SharedValue<number> }) {
  const { text } = useTheme();
  const props = useAnimatedProps(() => ({ strokeDashoffset: AROUND * (1 - left.value) }));
  return (
    <View style={styles.ring}>
      <Svg width={22} height={22} style={styles.arc}>
        <Arc cx={11} cy={11} r={RADIUS} fill="none" stroke={text} strokeWidth={1.5} strokeDasharray={AROUND}
          animatedProps={props} />
      </Svg>
      <Check size={12} color={text} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: size.space[0] },
  player: { justifyContent: 'space-around' },
  off: { opacity: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  choice: {
    minWidth: size.row, minHeight: size.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: size.space[1], paddingHorizontal: size.space[3], borderRadius: size.row / 2,
  },
  /** Five in a row: they do without the air at their sides. */
  tight: { width: size.row, height: size.row, alignItems: 'center', justifyContent: 'center' },
  chosen: { borderRadius: size.row / 2 },
  done: { paddingLeft: size.space[2] },
  ring: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  arc: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
});
