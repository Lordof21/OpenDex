import Check from 'lucide-react-native/icons/check';
import Pause from 'lucide-react-native/icons/pause';
import Play from 'lucide-react-native/icons/play';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler, Pressable, StyleSheet, useWindowDimensions, View, type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  cancelAnimation, Easing, FadeIn, FadeOut, useAnimatedProps, useEvent, useSharedValue, withDelay, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { useShallow } from 'zustand/react/shallow';
import { request } from '../bridge';
import { t } from '../i18n';
import type { Adjusted } from '../native/PadViewNativeComponent';
import type { Reason } from '../protocol';
import {
  adjusted, chosen, closeQuick, hold, listOf, livePosition, openQuick, pick, setQuick, shownKind, takeBack, useMedia,
  type Item, type Kind,
} from '../state/media';
import { count } from '../state/tips';
import { colors, size } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';
import { useWork } from './actions';
import { AdjustBlock, CancelPill, type Readout } from './AdjustBlock';

const CLOSE_MS = 8_000;
const RING_MS = 3_000;           // the last of them can be seen running out
const ABOVE_DP = 12;             // the way out stays that far above the system's area

type Options = {
  /** The pad works and nothing lies over it. */
  isUsable: boolean;
  /** A screen reader needs its time: then only the user closes it. */
  isSpoken: boolean;
};

export type Quick = ReturnType<typeof useQuickAdjust>;

/**
 * Quick adjust: two fingers on the pad turn a volume or wind a video. The pad does the sums and speaks to the PC; here
 * is what it adjusts (`adjust`, a property of the pad), what comes back for the eye (`readout`), and when it ends.
 */
export function useQuickAdjust({ isUsable, isSpoken }: Options) {
  // The pad and the live picture both have it, and it is open on the one that can be used.
  const kind = useMedia((media) => (isUsable ? shownKind(media) : null));
  const isOpen = kind !== null;
  const source = useMedia((media) => (kind === null ? null : chosen(kind)(media)));
  const ids = useMedia(useShallow((media) => (kind === null ? [] : listOf(kind)(media).map(({ id }) => id))));
  const isListOpen = useMedia((media) => media.isListOpen);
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
      case 'source': {
        const next = listOf(now)(media)[at];
        if (next) pick(now, next.id);
        break;
      }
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
      if (!hasAdjusted.current) count('adjust_unused');
    };
  }, [isOpen]);
  const ring = useAutoClose(isOpen && !isSliding && !isListOpen && !isSpoken, touched);

  const adjust = useMemo(
    () => (kind === null || source === null ? '' : targetOf(kind, source, ids, floor)), [kind, source, ids, floor]);
  return {
    kind, source, hasMore: ids.length > 1, isSliding, refused, said: work.said, readout, ring, adjust, onAdjust,
    open: openQuick,
    touch: () => setTouched((times) => times + 1),
    run: work.run,
    /** The PC said no to what the fingers wanted. */
    refuse: (reason: Reason) => {
      takeBack();
      work.fail(reason);
    },
    /** A tap after adjusting means that the user is done and clicks on. */
    noteGesture: (name: string) => {
      if (!isOpen || name !== 'tap' || !hasAdjusted.current) return;
      count('adjust_tap');
      closeQuick();
    },
  };
}

/** For QuickAdjust.java. A place that nobody knows, or that cannot be changed, is left out. */
function targetOf(kind: Kind, source: Item, ids: readonly string[], floor: number): string {
  const { id, level, video, playing } = source;
  const about = { src: id, source: ids.indexOf(id), count: ids.length, floor };
  if (kind === 'volume') return JSON.stringify({ kind, level: level ?? undefined, ...about });
  if (video?.arrows) return JSON.stringify({ kind: 'arrows', ...about });
  const pos = video?.seekable ? livePosition(source) : null;
  return JSON.stringify({ kind, pos: pos ?? undefined, len: video?.len ?? undefined, playing, ...about });
}

/** Down to where the fingers can rest, in dp from the top. */
function useFloor(): number {
  const { height } = useWindowDimensions();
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

type Props = {
  quick: Quick;
  /** Where the button is out of which it opens, in dp from the bottom and from that side. */
  corner: { bottom: number; side: number };
  mirrored: boolean;
};

export function QuickAdjust({ quick, corner, mirrored }: Props) {
  const { kind, source, isSliding, readout } = quick;
  if (kind === null) return null;
  return (
    <>
      <AdjustBlock kind={kind} source={source} hasMore={quick.hasMore} isSliding={isSliding} refused={quick.refused}
        said={quick.said} readout={readout} />
      {isSliding && kind === 'video' && <CancelPill readout={readout} />}
      <Pill quick={quick} kind={kind} place={{ bottom: corner.bottom, [mirrored ? 'left' : 'right']: corner.side }} />
    </>
  );
}

function Pill({ quick, kind, place }: { quick: Quick; kind: Kind; place: object }) {
  const video = useMedia(chosen('video'));
  const choose = (next: Kind) => {
    setQuick(next);
    quick.touch();
  };
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={[styles.pill, place]}>
      <View style={styles.row}>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Choice label={t('quick.volume')} isOn={kind === 'volume'} onPress={() => choose('volume')} />
          {video && <Choice label={t('quick.video')} isOn={kind === 'video'} onPress={() => choose('video')} />}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('quick.done')} onPress={closeQuick}
          style={[styles.choice, styles.done]}>
          <Ring left={quick.ring} />
          <Txt onPad role="second">{t('quick.done')}</Txt>
        </Pressable>
      </View>
      {video && <Player video={video} quick={quick} />}
    </Animated.View>
  );
}

function Choice({ label, isOn, onPress }: { label: string; isOn: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: isOn }} onPress={onPress}
      style={[styles.choice, isOn && styles.chosen]}>
      <Txt onPad role="second" tone={isOn ? 'onText' : 'text'}>{label}</Txt>
    </Pressable>
  );
}

const JUMP = 10_000;
const BACK = -10_000;

/** The three that need no slide. They are for the video, also while the fingers turn the volume. */
function Player({ video: { id: src, playing, video }, quick: { run, touch } }: { video: Item; quick: Quick }) {
  const ask = (work: () => Promise<void>) => () => {
    touch();
    void run(work);
  };
  const jump = (by: typeof JUMP | typeof BACK) => ask(() => request({ t: 'media', src, act: 'jump', by }));
  return (
    <View style={styles.row}>
      <Button onPad small kind="ghost" label="-10" says={t('quick.back')} disabled={!video?.seekable} onPress={jump(BACK)} />
      <Button onPad small kind="ghost" label="" says={t(playing ? 'quick.pause' : 'quick.play')} icon={playing ? Pause : Play}
        onPress={ask(() => request({ t: 'media', src, act: 'toggle' }))} />
      <Button onPad small kind="ghost" label="+10" says={t('quick.forward')} disabled={!video?.seekable} onPress={jump(JUMP)} />
    </View>
  );
}

const RADIUS = 9;
const AROUND = 2 * Math.PI * RADIUS;
const Arc = Animated.createAnimatedComponent(Circle);

/** Runs out before it closes by itself. */
function Ring({ left }: { left: SharedValue<number> }) {
  const props = useAnimatedProps(() => ({ strokeDashoffset: AROUND * (1 - left.value) }));
  return (
    <View style={styles.ring}>
      <Svg width={22} height={22} style={styles.arc}>
        <Arc cx={11} cy={11} r={RADIUS} fill="none" stroke={colors.pad.text} strokeWidth={1.5} strokeDasharray={AROUND}
          animatedProps={props} />
      </Svg>
      <Check size={12} color={colors.pad.text} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { position: 'absolute', padding: size.space[0], borderRadius: size.row / 2 + size.space[0], backgroundColor: colors.pad.card },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  choice: {
    minWidth: size.row, minHeight: size.row, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: size.space[1], paddingHorizontal: size.space[3], borderRadius: size.row / 2,
  },
  chosen: { backgroundColor: colors.pad.text },
  done: { paddingLeft: size.space[2] },
  ring: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  arc: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
});
