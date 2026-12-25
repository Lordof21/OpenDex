import Check from 'lucide-react-native/icons/check';
import Close from 'lucide-react-native/icons/x';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, StatusBar, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TouchDemo, useDemoClock } from '../components/TouchDemo';
import { LessonScene } from '../components/LessonScene';
import { PracticePad } from '../components/PracticePad';
import { t } from '../i18n';
import { madeInstead, nextLesson, type Gesture } from '../lib/gestures';
import { useLowerRoom, useWindowSize } from '../lib/window';
import { useSettings } from '../state/settings';
import { useTab } from '../state/tab';
import { noteGesture, saveCounts, timesOf } from '../state/tips';
import { colors, OnPad, size } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';

/** A drag begins with a tap: what looks like another gesture may still become this one. */
const WAIT_MS = 900;
const WIDEST = 440;

export const isKnown = ({ seen }: Gesture) => seen.some((one) => timesOf(one) > 0);

type Props = { gesture: Gesture; onNext: (gesture: Gesture) => void; onClose: () => void };

/**
 * One gesture: dots show it beside what comes of it, and below the user tries it. Done right it is ticked off for good.
 * It covers everything and can be left at any time.
 */
export function GestureLesson({ gesture, onNext, onClose }: Props) {
  const { top, left, right } = useSafeAreaInsets();
  const bottom = useLowerRoom();
  const { width, height } = useWindowSize();
  const isWide = width > height;
  const [isDone, setDone] = useState(false);
  const [other, setOther] = useState<Gesture | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    useTab.setState({ isLearning: true });
    return () => useTab.setState({ isLearning: false });
  }, []);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const made = (name: string) => {
    if (gesture.seen.includes(name)) {
      clearTimeout(timer.current);
      setOther(null);
      if (isDone) return;
      setDone(true);
      noteGesture(name);
      saveCounts();
      return;
    }
    const instead = madeInstead(name);
    if (isDone || !instead) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOther(instead), WAIT_MS);
  };
  const next = nextLesson(isKnown, gesture);
  const said = isDone ? t('lesson.done') : other ? t('lesson.other', { name: t(other.name) }) : t('lesson.try');
  const room = Math.min(WIDEST, (isWide ? (width - left - right) / 2 : width) - 2 * size.space[3]);

  return (
    <OnPad.Provider value>
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} testID="lesson" accessibilityViewIsModal
        style={[StyleSheet.absoluteFill, styles.page, { paddingTop: top, paddingBottom: bottom + size.space[2], paddingLeft: left, paddingRight: right }]}>
        <StatusBar barStyle="light-content" />
        <View style={[styles.whole, isWide && styles.beside]}>
          <View style={[styles.show, isWide && styles.half]}>
            <View style={styles.head}>
              <View style={styles.words}>
                <Txt role="title" accessibilityRole="header">{t(gesture.name)}</Txt>
                <Txt role="second" tone="muted">{t(gesture.does)}</Txt>
              </View>
              <Button kind="secondary" icon={Close} label="" says={t('action.close')} onPress={onClose} />
            </View>
            <Demonstration gesture={gesture} width={room} />
          </View>
          <View style={[styles.try, isWide && styles.half]}>
            <View style={[styles.pad, isDone && styles.padDone]}>
              <View pointerEvents="none" accessibilityLiveRegion="polite" style={styles.said}>
                {isDone && (
                  <Animated.View entering={ZoomIn.springify()} style={styles.tick}><Check size={32} color={colors.pad.onText} /></Animated.View>
                )}
                <Txt role={isDone ? 'title' : 'body'} style={styles.centre}>{said}</Txt>
                {!isDone && <Txt role="small" tone="muted" style={styles.centre}>{t('lesson.safe')}</Txt>}
              </View>
              <PracticePad reader={gesture.reader ?? 'pad'} onGesture={made} />
            </View>
            <View style={styles.foot}>
              {next
                ? <Button kind={isDone ? 'primary' : 'secondary'} label={t(isDone ? 'lesson.next' : 'tip.skip')} onPress={() => onNext(next)} />
                : <Button kind={isDone ? 'primary' : 'secondary'} label={t(isDone ? 'quick.done' : 'action.close')} onPress={onClose} />}
            </View>
          </View>
        </View>
      </Animated.View>
    </OnPad.Provider>
  );
}

function Demonstration({ gesture, width }: { gesture: Gesture; width: number }) {
  const clock = useDemoClock(gesture.demo);
  const isReversed = useSettings((settings) => !settings.scrollNatural);
  const inside = width - size.space[2];
  const screen = Math.round(inside * 0.56);
  return (
    <View style={styles.demo}>
      <LessonScene name={gesture.scene} effect={clock.effect} width={screen} isReversed={isReversed} />
      <TouchDemo demo={gesture.demo} clock={clock} side={inside - screen} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.pad.background },
  whole: { flex: 1, gap: size.space[3], paddingHorizontal: size.space[3], paddingTop: size.space[2] },
  beside: { flexDirection: 'row' },
  half: { flex: 1, justifyContent: 'center' },
  show: { gap: size.space[3] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: size.space[2] },
  words: { flex: 1, gap: size.space[0] },
  demo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: size.space[2] },
  try: { flex: 1, gap: size.space[2] },
  pad: {
    flex: 1, borderRadius: size.card, borderWidth: 1, borderColor: colors.pad.line, backgroundColor: colors.pad.sheet, overflow: 'hidden',
  },
  padDone: { borderColor: colors.pad.connected },
  said: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: size.space[1], padding: size.space[4] },
  tick: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.pad.connected },
  centre: { textAlign: 'center' },
  foot: { minHeight: size.row },
});
