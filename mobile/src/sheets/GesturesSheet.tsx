import Check from 'lucide-react-native/icons/check';
import Unknown from 'lucide-react-native/icons/circle-question-mark';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t, type Key } from '../i18n';
import {
  BAR_GESTURES, LESSONS, nextLesson, PAD_GESTURES, QUICK_GESTURES, VIEW_GESTURES, WINDOW_GESTURES, type Gesture,
} from '../lib/gestures';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { FingerDemo } from '../ui/FingerDemo';
import { Card, Group, Heading } from '../ui/parts';
import { Sheet } from '../ui/Sheet';
import { Txt } from '../ui/Txt';
import { GestureLesson, isKnown } from './GestureLesson';

const GROUPS: readonly { heading?: Key; gestures: readonly Gesture[] }[] = [
  { gestures: PAD_GESTURES },
  { heading: 'gestures.window', gestures: WINDOW_GESTURES },
  { heading: 'pad.adjust', gestures: QUICK_GESTURES },
  { heading: 'gestures.view', gestures: VIEW_GESTURES },
  { heading: 'gestures.bar', gestures: BAR_GESTURES },
];

/** What the fingers can do. A tick stands at what the user has already done, a question mark at the rest; a touch teaches it. */
export function GesturesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [lesson, setLesson] = useState<Gesture | null>(null);
  const next = nextLesson(isKnown);
  const known = LESSONS.filter(isKnown).length;
  return (
    <>
      <View pointerEvents="box-none" importantForAccessibility={lesson ? 'no-hide-descendants' : 'auto'} style={StyleSheet.absoluteFill}>
      <Sheet open={open} onClose={onClose} title={t('sheet.gestures')}>
        <Card>
          <Txt>{t(next ? 'lesson.known' : 'lesson.all_known', { done: known, all: LESSONS.length })}</Txt>
          {next && <Button kind="primary" label={t('lesson.learn_next')} onPress={() => setLesson(next)} />}
        </Card>
        {GROUPS.map(({ heading, gestures }) => (
          <View key={heading ?? 'pad'} style={styles.part}>
            {heading && <Heading>{t(heading)}</Heading>}
            <Group>{gestures.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} onPress={() => setLesson(gesture)} />)}</Group>
          </View>
        ))}
      </Sheet>
      </View>
      {open && lesson && (
        <GestureLesson key={LESSONS.indexOf(lesson)} gesture={lesson} onNext={setLesson} onClose={() => setLesson(null)} />
      )}
    </>
  );
}

function GestureRow({ gesture, onPress }: { gesture: Gesture; onPress: () => void }) {
  const theme = useTheme();
  const { name, does, demo } = gesture;
  const isDone = isKnown(gesture);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t(name)}. ${t(does)}`}
      accessibilityValue={{ text: t(isDone ? 'gesture.known' : 'gesture.unknown') }} onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <FingerDemo demo={demo} />
      <View style={styles.words}>
        <Txt>{t(name)}</Txt>
        <Txt role="second" tone="muted">{t(does)}</Txt>
      </View>
      {isDone ? <Check size={20} color={theme.connected} /> : <Unknown size={20} color={theme.muted} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  part: { gap: size.space[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: size.space[2], paddingVertical: size.space[1] },
  words: { flex: 1 },
});
