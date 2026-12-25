import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardPanel, useKeyboard } from '../components/KeyboardPanel';
import { t } from '../i18n';
import PadView from '../native/PadViewNativeComponent';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { currentTip, noteGesture, noteShortcut, skipTips, useTips } from '../state/tips';
import { colors, size } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';

// Behind a condition and not an import: the release bundle then has neither the bar nor what it needs.
const TrialBar = __DEV__
  ? (require('../trial/TrialBar') as typeof import('../trial/TrialBar')).TrialBar
  : () => null;

/** The whole screen is the touchpad. Fingers never reach JavaScript; only settings go down and events come up. */
export function PadScreen() {
  const enabled = useLink(canControl);
  const keyboard = useKeyboard();
  const onGesture = (name: string) => {
    noteGesture(name);
    keyboard.noteGesture(name);
  };
  return (
    <View style={styles.screen}>
      <PadView
        {...usePadProps()}
        enabled={enabled}
        onPadGesture={(event) => onGesture(event.nativeEvent.name)}
        onPadNotice={noteShortcut}
        style={StyleSheet.absoluteFill}
      />
      {enabled && <TipLine />}
      <TrialBar />
      <KeyboardPanel {...keyboard.panel} />
    </View>
  );
}

/** One sentence in the middle, where the first finger goes anyway. */
function TipLine() {
  const tip = useTips(currentTip);
  const { bottom } = useSafeAreaInsets();
  if (tip === null) return null;
  return (
    <View pointerEvents="box-none" style={[styles.tip, { paddingBottom: bottom }]}>
      <Txt onPad tone="muted" pointerEvents="none" accessibilityLiveRegion="polite" style={styles.words}>
        {t(tip === 'move' ? 'tip.move' : 'tip.scroll')}
      </Txt>
      <Button onPad small kind="ghost" label={t('tip.skip')} onPress={skipTips} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.pad.background },
  tip: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: size.space[1], padding: size.space[4] },
  words: { textAlign: 'center' },
});
