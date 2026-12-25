import Down from 'lucide-react-native/icons/chevron-down';
import Up from 'lucide-react-native/icons/chevron-up';
import { useEffect, useMemo, useState } from 'react';
import { PixelRatio, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, {
  FadeIn, FadeOut, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSequence,
  withTiming, type SharedValue,
} from 'react-native-reanimated';
import { snapshot } from '../bridge';
import { t } from '../i18n';
import { clock, signed } from '../lib/format';
import { livePosition, showList, type Item, type Kind } from '../state/media';
import { colors, font, mm, size } from '../theme';
import { Txt } from '../ui/Txt';
import { nameOf } from './VolumeNote';

/** What the fingers do right now, as PadViewNativeComponent.ts tells it. */
export type Readout = Readonly<Record<'value' | 'delta' | 'tier' | 'placement' | 'out', SharedValue<number>>> & {
  isOut: SharedValue<boolean>;
};

/** By `placement`, in millimetres: QuickAdjustMath.java keeps the hand away from exactly there. */
const PLACES = [{ top: 22, height: 24 }, { top: 12, height: 8 }, { top: 4, height: 8 }, { top: 38, height: 24 }] as const;
const SIDE_MM = 4;
const SOURCE_MM = 14;            // the right end belongs to the finger that goes through the sources
const OUT_MM = { width: 20, height: 8 } as const;
const NAMED_MS = 1_000;

/** Millimetres to dp, down and across. */
export function useMillimetres() {
  return useMemo(() => {
    const { xdpi, ydpi } = snapshot().screen;
    const ratio = PixelRatio.get();
    return { across: (length: number) => mm(length, xdpi, ratio), down: (length: number) => mm(length, ydpi, ratio) };
  }, []);
}

type Props = {
  kind: Kind;
  source: Item | null;
  /** Than this one source. */
  hasMore: boolean;
  isSliding: boolean;
  /** Counts up whenever the fingers began where the hand would cover it. */
  refused: number;
  said: string | null;
  readout: Readout;
};

/** Above the fingers, wherever they are: what is adjusted, how it stands and by how much it changes. */
export function AdjustBlock({ kind, source, hasMore, isSliding, refused, said, readout }: Props) {
  const { width, height } = useWindowDimensions();
  const { across, down } = useMillimetres();
  const idle = height >= width ? 0 : 2;
  const places = useMemo(() => PLACES.map((place) => ({ top: down(place.top), height: down(place.height) })), [down]);
  const place = useAnimatedStyle(() => places[isSliding ? readout.placement.value : idle] ?? places[idle]!);

  const light = useSharedValue(1);
  useEffect(() => {
    if (refused > 0) light.value = withSequence(withTiming(0.3, { duration: 90 }), withTiming(1, { duration: 300 }));
  }, [refused, light]);
  const flash = useAnimatedStyle(() => ({ opacity: light.value }));

  const isVideo = kind === 'video';
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} pointerEvents="box-none"
      style={[styles.block, { left: across(SIDE_MM), right: across(SIDE_MM) }, place, flash]}>
      <View pointerEvents="box-none" style={styles.words}>
        <SourceName source={source} hasMore={hasMore} />
        {source && (isSliding ? <Moving kind={kind} source={source} readout={readout} /> : <Resting kind={kind} source={source} />)}
        {said !== null && <Txt onPad role="second" tone="warning" accessibilityLiveRegion="polite">{said}</Txt>}
      </View>
      <View pointerEvents="none" style={[styles.end, { width: across(SOURCE_MM) }]}>
        {isSliding && isVideo && !source?.video?.arrows ? <Tiers tier={readout.tier} /> : hasMore && !isSliding && (
          <>
            <Up size={22} color={colors.pad.muted} />
            <Down size={22} color={colors.pad.muted} />
          </>
        )}
      </View>
      {source && <Bar kind={kind} source={source} isSliding={isSliding} value={readout.value} />}
    </Animated.View>
  );
}

function SourceName({ source, hasMore }: { source: Item | null; hasMore: boolean }) {
  if (source === null) return <Txt onPad role="second" tone="muted">{t('quick.nothing')}</Txt>;
  const name = source.copy ? t('quick.copy', { name: nameOf(source) }) : nameOf(source);
  const words = <Txt onPad role="second" tone="muted" numberOfLines={1}>{name}</Txt>;
  if (!hasMore) return words;
  return (
    <Pressable accessibilityRole="button" accessibilityHint={t('quick.sources')} hitSlop={size.space[2]}
      onPress={() => showList(true)}>
      {words}
    </Pressable>
  );
}

/** With no finger on the glass. */
function Resting({ kind, source }: { kind: Kind; source: Item }) {
  const { level, video, playing } = source;
  useSecond(kind === 'video' && playing);
  if (kind === 'volume') {
    return level === null
      ? <Txt onPad tone="muted">{t('quick.unknown')}</Txt>
      : <Txt onPad style={styles.value}>{t('set.percent', { value: level })}</Txt>;
  }
  if (video?.live) return <Txt onPad style={styles.value}>{t('quick.live')}</Txt>;
  const pos = livePosition(source);
  if (pos === null) return <Txt onPad tone="muted">{t(video?.arrows ? 'quick.steps' : 'quick.no_place')}</Txt>;
  return (
    <View style={styles.beside}>
      <Txt onPad style={styles.value}>{clock(pos)}</Txt>
      {video?.len != null && <Txt onPad role="mono" tone="muted">{clock(video.len)}</Txt>}
    </View>
  );
}

/** Draws again every second while something plays. */
function useSecond(isRunning: boolean) {
  const [, setCount] = useState(0);
  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = setInterval(() => setCount((count) => count + 1), 1_000);
    return () => clearInterval(timer);
  }, [isRunning]);
}

const HOLE = '#';

/** Under the fingers: written on the UI thread, 120 times a second if need be. */
function Moving({ kind, source, readout: { value, delta } }: { kind: Kind; source: Item; readout: Readout }) {
  const isSteps = source.video?.arrows === true;
  const words = useMemo(() => ({
    percent: t('set.percent', { value: HOLE }),
    on: t('quick.steps_on', { count: HOLE }),
    back: t('quick.steps_back', { count: HOLE }),
  }), []);
  const main = useDerivedValue(() => {
    if (kind === 'volume') return words.percent.replace(HOLE, `${Math.trunc(value.value)}`);
    if (!isSteps) return signed(delta.value);
    return (delta.value < 0 ? words.back : words.on).replace(HOLE, `${Math.abs(delta.value)}`);
  });
  const way = useDerivedValue(() => `${clock(value.value - delta.value)} → ${clock(value.value)}`);
  return (
    <View style={styles.beside}>
      <Live text={main} style={styles.value} />
      {kind === 'video' && !isSteps && <Live text={way} style={styles.way} />}
    </View>
  );
}

const AnimatedInput = Animated.createAnimatedComponent(TextInput);

/** Text that changes without React: only a text field takes it from the UI thread. */
function Live({ text, style }: { text: SharedValue<string>; style: object }) {
  return (
    <AnimatedInput editable={false} caretHidden pointerEvents="none" importantForAccessibility="no" text={text}
      style={[styles.live, style]} />
  );
}

function Bar({ kind, source, isSliding, value }: { kind: Kind; source: Item; isSliding: boolean; value: SharedValue<number> }) {
  const most = kind === 'volume' ? 100 : source.video?.len ?? 0;
  const now = (kind === 'volume' ? source.level : livePosition(source)) ?? 0;
  const style = useAnimatedStyle(() => ({
    width: `${most > 0 ? Math.min(100, ((isSliding ? value.value : now) / most) * 100) : 0}%`,
  }));
  if (most === 0) return null;
  return <View pointerEvents="none" style={styles.rail}><Animated.View style={[styles.fill, style]} /></View>;
}

/** Three speeds, one line each, the fastest above, as the finger finds them. The name of a new one stands there for a second. */
function Tiers({ tier }: { tier: SharedValue<number> }) {
  const names = useMemo(() => [t('quick.fine'), t('quick.normal'), t('quick.coarse')], []);
  const seen = useSharedValue(0);
  const name = useDerivedValue(() => names[tier.value] ?? '');
  useAnimatedReaction(() => tier.value, (now, before) => {
    if (before !== null && now !== before) seen.value = withSequence(withTiming(1, { duration: 60 }), withDelay(NAMED_MS, withTiming(0)));
  });
  const style = useAnimatedStyle(() => ({ opacity: seen.value }));
  return (
    <>
      <Animated.View style={[styles.tier, style]}><Live text={name} style={styles.tierName} /></Animated.View>
      {[2, 1, 0].map((one) => <TierLine key={one} one={one} tier={tier} />)}
    </>
  );
}

function TierLine({ one, tier }: { one: number; tier: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ opacity: tier.value === one ? 1 : 0.3 }));
  return <Animated.View style={[styles.line, { width: 12 + one * 8 }, style]} />;
}

/** Lifting the fingers here leaves the video where it was. The pad says where it is and whether they are on it. */
export function CancelPill({ readout: { out, isOut } }: { readout: Readout }) {
  const { across, down } = useMillimetres();
  const width = across(OUT_MM.width);
  const height = down(OUT_MM.height);
  const perMillimetre = down(1);
  const style = useAnimatedStyle(() => ({
    opacity: out.value < 0 ? 0 : 1,
    top: out.value * perMillimetre - height / 2,
    backgroundColor: isOut.value ? colors.pad.error : colors.pad.secondary,
    transform: [{ scale: withTiming(isOut.value ? 1.15 : 1, { duration: 120 }) }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[styles.out, { width, height, marginLeft: -width / 2 }, style]}>
      <Txt onPad role="second">{t('quick.cancel')}</Txt>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  block: {
    position: 'absolute', flexDirection: 'row', alignItems: 'center', overflow: 'hidden', paddingLeft: size.space[3],
    borderRadius: size.card, backgroundColor: colors.pad.card,
  },
  words: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: size.space[2] },
  beside: { flexGrow: 1, flexDirection: 'row', alignItems: 'baseline', columnGap: size.space[2] },
  value: { ...font.mono, fontSize: 24, lineHeight: 32 },
  way: { ...font.mono, color: colors.pad.muted },
  live: { padding: 0, color: colors.pad.text, includeFontPadding: false },
  end: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: size.space[0] },
  rail: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: colors.pad.line },
  fill: { height: 3, backgroundColor: colors.pad.text },
  tier: { position: 'absolute', top: size.space[0], left: -size.row, right: 0 },
  tierName: { ...font.small, textAlign: 'right', paddingRight: size.space[1] },
  line: { height: 3, borderRadius: 2, backgroundColor: colors.pad.text },
  out: { position: 'absolute', left: '50%', alignItems: 'center', justifyContent: 'center', borderRadius: size.row },
});
