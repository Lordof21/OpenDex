import Cable from 'lucide-react-native/icons/cable';
import Hand from 'lucide-react-native/icons/hand';
import Lock from 'lucide-react-native/icons/lock';
import Monitor from 'lucide-react-native/icons/monitor';
import Moon from 'lucide-react-native/icons/moon';
import Plus from 'lucide-react-native/icons/plus';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import Wifi from 'lucide-react-native/icons/wifi';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { disconnect, forgetPc, request, usePc } from '../bridge';
import { useAction } from '../components/actions';
import { t, type Key } from '../i18n';
import { reasonText } from '../lib/statusModel';
import { reasonOf, type LinkInfo } from '../protocol';
import { useLink } from '../state/link';
import { useStatus } from '../state/status';
import { size, useTheme } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Group, Heading, Row } from '../ui/parts';
import { Sheet } from '../ui/Sheet';
import { Txt } from '../ui/Txt';

type Props = {
  open: boolean;
  onClose: () => void;
  onPair: () => void;
  onOpen: (sheet: 'gestures' | 'settings') => void;
};

/** What the pill has no room for: the whole sentence, the line, and the paired PCs. */
export function StatusSheet({ open, onClose, onPair, onOpen }: Props) {
  return (
    <Sheet open={open} onClose={onClose} title={t('sheet.title')} head={<Head />}>
      <Now onPair={onPair} />
      <View style={styles.tiles}>
        <Power />
        <Tile icon={Hand} label={t('sheet.gestures')} onPress={() => onOpen('gestures')} />
        <Tile icon={Sliders} label={t('sheet.settings')} onPress={() => onOpen('settings')} />
      </View>
      <Computers onPair={onPair} />
    </Sheet>
  );
}

/** Which PC, whether it is there and over which line: what one opens this for, so it is the largest. */
function Head() {
  const theme = useTheme();
  const { status: { text, tone } } = useStatus();
  const line = useLink((link) => link.line);
  const rtt = useLink((link) => link.rtt);
  const colour = { ok: theme.connected, busy: theme.muted, warn: theme.warning, error: theme.error, off: theme.muted }[tone];
  const way = line && [t(line === 'usb' ? 'sheet.usb' : 'sheet.wifi'), rtt !== null && t('sheet.delay', { ms: rtt })]
    .filter(Boolean).join(' · ');
  const Way = line === 'usb' ? Cable : Wifi;
  return (
    <View style={styles.head}>
      <View style={[styles.pc, { backgroundColor: theme.group }]}>
        <Monitor size={28} color={theme.text} />
        <View style={[styles.dot, { backgroundColor: colour, borderColor: theme.sheet }]} />
      </View>
      <View style={styles.words}>
        <Txt role="title" accessibilityRole="header" accessibilityLiveRegion="polite" numberOfLines={2}>{text}</Txt>
        {way && (
          <View style={styles.way}>
            <Way size={16} color={theme.muted} />
            <Txt role="second" tone="muted">{way}</Txt>
          </View>
        )}
      </View>
    </View>
  );
}

function Now({ onPair }: { onPair: () => void }) {
  const { status } = useStatus();
  // What "explain" would open is on the screen already.
  const { run, busy, said } = useAction({ onExplain: () => undefined, onPair });
  const { detail, action, hasUpdate } = status;
  const words = said ?? detail;
  const canAct = action !== null && action.name !== 'explain';
  const isConnected = useLink((link) => link.link === 'CONNECTED');
  return (
    <>
      {words && <Txt tone="muted" accessibilityLiveRegion="polite" style={styles.detail}>{words}</Txt>}
      {canAct && <Button kind="primary" label={action.label} busy={busy} onPress={() => run(action.name)} />}
      {!canAct && isConnected && <Button label={t('action.disconnect')} onPress={disconnect} />}
      {hasUpdate && (
        <Group>
          <Row title={t('sheet.update_ready')}>
            <Button small label={t('action.update')} busy={busy} onPress={() => run('update')} />
          </Row>
        </Group>
      )}
    </>
  );
}

type TileProps = { icon: Icon; label: string; under?: string | null; onPress: () => void; isOn?: boolean };

function Tile({ icon: Sign, label, under, onPress, isOn }: TileProps) {
  const theme = useTheme();
  const colour = isOn ? theme.onText : theme.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [
        styles.tile, { backgroundColor: isOn ? theme.text : theme.group }, pressed && styles.pressed]}>
      <Sign size={24} color={colour} />
      <Txt role="second" numberOfLines={2} style={[styles.name, { color: colour }]}>{label}</Txt>
      {under && <Txt role="small" tone="muted" numberOfLines={3} accessibilityLiveRegion="polite" style={styles.name}>{under}</Txt>}
    </Pressable>
  );
}

type Act = 'lock' | 'sleep';

function Power() {
  const may = useLink((link) => link.link === 'CONNECTED' && link.state?.control === 'on');
  const isOpen = useLink((link) => link.state?.lock === 'open');
  const canSleep = useLink((link) => link.state?.can_sleep === true);
  if (!may) return null;
  return (
    <>
      {isOpen && <PowerTile act="lock" title="sheet.lock" icon={Lock} />}
      {canSleep && <PowerTile act="sleep" title="sheet.sleep" icon={Moon} />}
    </>
  );
}

/** The PC counts, so it goes on with the phone in a pocket. Meanwhile the tile is the way back. */
function PowerTile({ act, title, icon }: { act: Act; title: Key; icon: Icon }) {
  const left = useLink((link) => (link.countdown?.act === act ? link.countdown.left : null));
  const [problem, setProblem] = useState<string | null>(null);

  const ask = async (what: Act | 'cancel') => {
    setProblem(null);
    try {
      await request({ t: 'power', act: what });
    } catch (error) {
      setProblem(reasonText(reasonOf(error)));
    }
  };
  if (left === null) return <Tile icon={icon} label={t(title)} under={problem} onPress={() => ask(act)} />;
  return <Tile icon={icon} label={t('action.cancel_in', { left })} isOn onPress={() => ask('cancel')} />;
}

function Computers({ onPair }: { onPair: () => void }) {
  const pcs = useLink((link) => link.pcs);
  const current = useLink((link) => link.pc?.id);
  return (
    <>
      <Heading>{t('sheet.computers')}</Heading>
      <Group>
        {pcs.map((pc) => <Computer key={pc.id} pc={pc} isCurrent={pc.id === current} />)}
        <Row icon={Plus} title={t('sheet.add')} onPress={onPair} />
      </Group>
    </>
  );
}

function Computer({ pc, isCurrent }: { pc: LinkInfo['pcs'][number]; isCurrent: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const forget = async () => {
    setBusy(true);
    try {
      await forgetPc(pc.id);                  // the row goes with the PC
    } catch (error) {
      setProblem(reasonText(reasonOf(error)));
      setBusy(false);
    }
  };

  const under = !pc.valid ? t('sheet.forgotten_there') : isCurrent ? t('sheet.current') : undefined;
  if (!asking) {
    return (
      // eslint-disable-next-line react-hooks/rules-of-hooks -- a call to the bridge, no hook
      <Row icon={Monitor} title={pc.name} under={under} onPress={isCurrent ? undefined : () => usePc(pc.id)}>
        <Button small kind="ghost" label={t('sheet.forget')} onPress={() => setAsking(true)} />
      </Row>
    );
  }
  return (
    <>
      <Row icon={Monitor} title={pc.name} under={problem ?? t('sheet.forget_ask', { name: pc.name })} />
      <View style={styles.answers}>
        <Button small kind="ghost" label={t('action.cancel')} onPress={() => setAsking(false)} />
        <Button small kind="destructive" label={t('sheet.forget')} busy={busy} onPress={forget} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: size.space[2], paddingVertical: size.space[0] },
  pc: { width: 56, height: 56, borderRadius: size.card, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', right: -3, bottom: -3, width: 16, height: 16, borderRadius: 8, borderWidth: 3 },
  words: { flex: 1 },
  answers: { flexDirection: 'row', justifyContent: 'flex-end', gap: size.space[1], paddingBottom: size.space[1] },
  way: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detail: { paddingHorizontal: size.space[1] },
  tiles: { flexDirection: 'row', gap: size.space[1] },
  tile: {
    flex: 1, minHeight: 92, justifyContent: 'space-between', gap: size.space[1], padding: size.space[2], borderRadius: 20,
  },
  pressed: { opacity: 0.7, transform: [{ scale: 0.97 }] },
  name: { fontWeight: '600' },
});
