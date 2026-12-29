import Check from 'lucide-react-native/icons/check';
import Close from 'lucide-react-native/icons/x';
import Minus from 'lucide-react-native/icons/minus';
import { useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { disconnect, haptic } from '../bridge';
import { useAction } from '../components/actions';
import { t, type Key } from '../i18n';
import { COLUMN } from '../lib/fit';
import { useLasts } from '../lib/lasts';
import { HELP_MS, stepsOf, type Outage, type Step } from '../lib/outage';
import { reasonDetail, reasonText, statusOf } from '../lib/statusModel';
import { useLink } from '../state/link';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { Card, Group, Heading } from '../ui/parts';
import { Txt } from '../ui/Txt';

type Props = { outage: Outage; onLeave: () => void; onPair: () => void; onOther: () => void };

const NAMES: Record<Step['name'], Key> = {
  net: 'chain.net', way: 'chain.way', app: 'chain.app', windows: 'chain.windows',
};
const HELP: readonly Key[] = ['chain.help_on', 'chain.help_net', 'chain.help_icon', 'chain.help_cable'];

/**
 * The PC cannot be reached: how far the way there still goes, what to do, and that it goes on by itself. It lies over
 * the screens, which stay as they are; when the line stands again it goes away.
 */
export function ConnectionScreen({ outage: { kind, reason, since }, onLeave, onPair, onOther }: Props) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const link = useLink((now) => now.link);
  const pc = useLink((now) => now.pc);
  const pcs = useLink((now) => now.pcs);
  const state = useLink((now) => now.state);
  const { run, busy, said } = useAction({ onExplain: () => undefined, onPair });
  const isEnded = kind === 'ended';
  const keepsApps = useLink((now) => now.keepsApps) && isEnded;
  const [left] = useState(() => Math.max(0, since + HELP_MS - Date.now()));
  const isStuck = useLasts(!isEnded, left);
  const isTrying = link === 'CONNECTING' || link === 'RECONNECTING' || link === 'CONNECTED';

  useEffect(() => haptic('start'), []);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onLeave();
      return true;
    });
    return () => back.remove();
  }, [onLeave]);

  // The same words and the same button as in the pill, so that the two never disagree.
  const { action } = statusOf({ link: isEnded ? 'IDLE' : 'WAITING', reason: reason ?? 'no_answer', pc, pcs, state });
  const offered = action && action.name !== 'explain' ? action : { name: 'retry' as const, label: t('action.retry') };
  const title = isEnded ? t(keepsApps ? 'chain.control_off' : 'chain.ended') : reasonText(reason ?? 'no_answer');
  const detail = isEnded ? (keepsApps ? t('chain.apps_stay') : null) : reasonDetail(reason ?? 'no_answer');
  // It comes by itself, unless somebody has to do something first.
  const isWaiting = !isEnded && reason !== 'cut' && reason !== 'unknown_phone';
  return (
    <Animated.View testID="outage" entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: top + size.space[4], paddingBottom: size.space[4] }]}>
        <View style={styles.head}>
          <Txt role="title" accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.centre}>{title}</Txt>
          {pc && <Txt role="second" tone="muted" style={styles.centre}>{pc.name}</Txt>}
        </View>
        {!isEnded && (
          <Card>
            {stepsOf(reason, state).map((step) => <Link key={step.name} {...step} />)}
          </Card>
        )}
        {detail && <Txt style={styles.centre}>{detail}</Txt>}
        {isWaiting && <Txt tone="muted" style={styles.centre}>{t('chain.by_itself')}</Txt>}
        {isStuck && (
          <View>
            <Heading>{t('chain.still')}</Heading>
            <Group>
              {HELP.map((key, at) => (
                <View key={key} style={styles.link}>
                  <Txt role="second" tone="muted" style={styles.number}>{at + 1}</Txt>
                  <Txt role="second" style={styles.name}>{t(key)}</Txt>
                </View>
              ))}
            </Group>
          </View>
        )}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: bottom + size.space[3] }]}>
        {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite" style={styles.centre}>{said}</Txt>}
        <Button kind="primary" label={offered.label} busy={busy || isTrying} onPress={() => run(offered.name)} />
        {keepsApps && <Button label={t('chain.cut_apps')} onPress={() => disconnect('apps')} />}
        <View style={styles.others}>
          <Button small kind="ghost" label={t('chain.other_pc')} onPress={onOther} />
          <Button small kind="ghost" label={t('action.close')} onPress={onLeave} />
        </View>
      </View>
    </Animated.View>
  );
}

function Link({ name, is }: Step) {
  const theme = useTheme();
  const { Sign, colour, says } = {
    ok: { Sign: Check, colour: theme.connected, says: 'chain.ok' as const },
    broken: { Sign: Close, colour: theme.error, says: 'chain.broken' as const },
    unknown: { Sign: Minus, colour: theme.muted, says: 'chain.unknown' as const },
  }[is];
  return (
    <View accessible accessibilityLabel={`${t(NAMES[name])}: ${t(says)}`} style={styles.link}>
      <Sign size={20} color={colour} />
      <Txt tone={is === 'unknown' ? 'muted' : undefined} style={styles.name}>{t(NAMES[name])}</Txt>
      <Txt role="second" tone="muted">{t(says)}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: COLUMN + 2 * size.space[3], alignSelf: 'center',
    paddingHorizontal: size.space[3], gap: size.space[3],
  },
  head: { gap: size.space[0] },
  centre: { textAlign: 'center' },
  link: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: size.space[2] },
  name: { flex: 1 },
  number: { width: 20, textAlign: 'center' },
  foot: {
    width: '100%', maxWidth: COLUMN + 2 * size.space[3], alignSelf: 'center', paddingHorizontal: size.space[3], gap: size.space[1],
  },
  others: { flexDirection: 'row', justifyContent: 'center', gap: size.space[1] },
});
