import Check from 'lucide-react-native/icons/check';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { BAR_GESTURES, PAD_GESTURES, QUICK_GESTURES, VIEW_GESTURES, WINDOW_GESTURES, type Gesture } from '../lib/gestures';
import { timesOf } from '../state/tips';
import { size, useTheme } from '../theme';
import { FingerDemo } from '../ui/FingerDemo';
import { Group, Heading } from '../ui/parts';
import { Sheet } from '../ui/Sheet';
import { Txt } from '../ui/Txt';

/** What the fingers can do. A touch on a row shows how; a tick stands at what the user has already done. */
export function GesturesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={t('sheet.gestures')}>
      <Group>{PAD_GESTURES.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} />)}</Group>
      <Heading>{t('gestures.window')}</Heading>
      <Group>{WINDOW_GESTURES.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} />)}</Group>
      <Heading>{t('pad.adjust')}</Heading>
      <Group>{QUICK_GESTURES.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} />)}</Group>
      <Heading>{t('gestures.view')}</Heading>
      <Group>{VIEW_GESTURES.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} />)}</Group>
      <Heading>{t('gestures.bar')}</Heading>
      <Group>{BAR_GESTURES.map((gesture) => <GestureRow key={gesture.name} gesture={gesture} />)}</Group>
    </Sheet>
  );
}

function GestureRow({ gesture: { name, does, seen, demo } }: { gesture: Gesture }) {
  const theme = useTheme();
  const [turn, setTurn] = useState(0);
  const isKnown = seen.some((one) => timesOf(one) > 0);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t(name)}. ${t(does)}`}
      accessibilityValue={isKnown ? { text: t('gesture.known') } : undefined}
      onPress={() => setTurn((count) => count + 1)} style={styles.row}>
      <FingerDemo demo={demo} turn={turn} />
      <View style={styles.words}>
        <Txt>{t(name)}</Txt>
        <Txt role="second" tone="muted">{t(does)}</Txt>
      </View>
      {isKnown && <Check size={18} color={theme.connected} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: size.space[2], paddingVertical: size.space[0] },
  words: { flex: 1 },
});
