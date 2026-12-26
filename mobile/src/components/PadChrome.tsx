import ArrowDown from 'lucide-react-native/icons/chevron-down';
import ArrowLeft from 'lucide-react-native/icons/chevron-left';
import ArrowRight from 'lucide-react-native/icons/chevron-right';
import ArrowUp from 'lucide-react-native/icons/chevron-up';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { send } from '../bridge';
import { t, type Key } from '../i18n';
import type { KeyName } from '../protocol';
import { currentTip, endTips, useTips, type PadTip } from '../state/tips';
import { colors, size } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Txt } from '../ui/Txt';

const BUTTON = 56;

const TIPS: Record<PadTip, Key> = { move: 'tip.move', scroll: 'tip.scroll', keyboard: 'tip.keyboard', adjust: 'tip.adjust' };

const SCROLLS: readonly { key: KeyName; name: Key; icon: Icon }[] = [
  { key: 'pageup', name: 'pad.scroll_up', icon: ArrowUp }, { key: 'pagedown', name: 'pad.scroll_down', icon: ArrowDown },
  { key: 'left', name: 'pad.scroll_left', icon: ArrowLeft }, { key: 'right', name: 'pad.scroll_right', icon: ArrowRight },
];

type Props = {
  /** A screen reader takes the fingers, so what the pad would feel has to be real buttons. */
  isSpoken: boolean;
  /** Quick adjust is open, and its readout stands where the tips are. */
  isAdjusting: boolean;
};

/** The few things that lie on the pad, beside its dock. */
export function PadChrome({ isSpoken, isAdjusting }: Props) {
  return (
    <>
      {!isAdjusting && <TipLine />}
      {isSpoken && (
        <View style={styles.scrolls}>
          {SCROLLS.map(({ key, name, icon }) => (
            <Round key={key} name={name} icon={icon} onPress={() => send({ t: 'key', key, mods: [] })} />
          ))}
        </View>
      )}
    </>
  );
}

function Round({ name, icon: Sign, onPress }: { name: Key; icon: Icon; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t(name)} onPress={onPress} style={styles.round}>
      <Sign size={22} color={colors.pad.muted} />
    </Pressable>
  );
}

/** One sentence at a time, below the pill. It goes when the user has done what it says. */
function TipLine() {
  const tip = useTips(currentTip);
  const { top } = useSafeAreaInsets();
  if (tip === null) return null;
  return (
    <Animated.View key={tip} entering={FadeIn} exiting={FadeOut.duration(400)} pointerEvents="box-none"
      style={[styles.tip, { top: top + 64 }]}>
      <Txt onPad tone="muted" pointerEvents="none" accessibilityLiveRegion="polite" style={styles.words}>
        {t(TIPS[tip])}
      </Txt>
      <Button onPad small kind="ghost" label={t('tip.skip')} onPress={() => endTips()} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tip: {
    position: 'absolute', left: size.space[4], right: size.space[2], flexDirection: 'row', alignItems: 'center',
    gap: size.space[1],
  },
  words: { flex: 1, textAlign: 'center' },
  round: {
    width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.pad.card,
  },
  scrolls: { position: 'absolute', left: size.space[3], top: '40%', flexDirection: 'row', flexWrap: 'wrap', gap: size.space[1] },
});
