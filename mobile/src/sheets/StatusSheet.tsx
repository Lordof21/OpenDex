import Cable from 'lucide-react-native/icons/cable';
import Hand from 'lucide-react-native/icons/hand';
import Lock from 'lucide-react-native/icons/lock';
import Monitor from 'lucide-react-native/icons/monitor';
import Moon from 'lucide-react-native/icons/moon';
import Plus from 'lucide-react-native/icons/plus';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import Wifi from 'lucide-react-native/icons/wifi';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { connectApps, disconnect, forgetPc, request, send, usePc } from '../bridge';
import { useAction, useWork } from '../components/actions';
import { t, type Key } from '../i18n';
import { appsOf, isOnPc } from '../lib/apps';
import { reasonText } from '../lib/statusModel';
import { reasonOf, type LinkInfo } from '../protocol';
import { useLink } from '../state/link';
import { usePcStore } from '../state/pc';
import { useStatus } from '../state/status';
import { size, useTheme } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Card, Group, Heading, Row, Toggle } from '../ui/parts';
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
      <Now onPair={onPair} onClose={onClose} />
      <View style={styles.tiles}>
        <Power />
        <Tile icon={Hand} label={t('sheet.gestures')} onPress={() => onOpen('gestures')} />
        <Tile icon={Sliders} label={t('sheet.settings')} onPress={() => onOpen('settings')} />
      </View>
      <Computers onPair={onPair} />
      <Quit />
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
  // The PC can be there without it: then the pad works, and the phone's windows do not.
  const isOff = useLink(({ link, state }) => link === 'CONNECTED' && state?.opendex === 'off');
  const way = line && [
    t(line === 'usb' ? 'sheet.usb' : 'sheet.wifi'), rtt !== null && t('sheet.delay', { ms: rtt }), isOff && t('reason.opendex_off')]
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

function Now({ onPair, onClose }: { onPair: () => void; onClose: () => void }) {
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
      {isConnected && <Parts onClose={onClose} />}
      {!canAct && isConnected && <Button label={t('action.disconnect')} onPress={() => { disconnect('all'); onClose(); }} />}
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

/** Longer than the PC takes to end a session, and to begin one. */
const SWITCH_MS = 15_000;

/** The two things that go over the line, each with its own switch. */
function Parts({ onClose }: { onClose: () => void }) {
  const state = useLink((link) => link.state);
  const devret = usePcStore((pc) => pc.devret);
  const apps = appsOf(state, devret);
  const count = devret?.items.filter((app) => app.where === 'pc').length ?? 0;
  const [wish, setWish] = useState<boolean | null>(null);
  const { run, said } = useWork();
  useEffect(() => send({ t: 'devret.list' }), []);
  // The PC has done it, or it will not any more: the switch shows what is.
  const isSettled = wish !== null && apps === (wish ? 'on' : 'off');
  useEffect(() => {
    if (wish === null) return undefined;
    const timer = setTimeout(() => setWish(null), isSettled ? 0 : SWITCH_MS);
    return () => clearTimeout(timer);
  }, [wish, isSettled]);

  // An older PC cannot be asked to take the phone back.
  const canReturn = apps === 'closed' || state?.phone !== undefined;
  const isOn = wish ?? isOnPc(apps);
  const isOff = apps === 'other' || apps === 'unknown' || (apps === 'off' && !canReturn);
  const change = (on: boolean) => {
    setWish(on);
    if (!on) disconnect('apps');
    else {
      void run(() => (apps === 'closed' ? request({ t: 'opendex.start' }) : connectApps())).then((problem) => {
        if (problem !== null) setWish(null);
      });
    }
  };
  const under = said ?? (wish !== null ? t(wish ? 'part.connecting' : 'part.ending') : {
    on: count > 0 ? t('part.windows', { count }) : t('part.no_windows'),
    connecting: t('part.connecting'),
    off: t(canReturn ? 'part.off' : 'part.from_pc'),
    closed: reasonText('opendex_off'),
    other: reasonText('other_phone'),
    unknown: undefined,
  }[apps]);
  const cutControl = () => {
    disconnect('control');
    onClose();
  };
  return (
    <Group>
      <Toggle title={t('part.control')} under={t('part.control_how')} on onChange={cutControl} />
      <Toggle title={t('part.apps')} under={under} on={isOn} disabled={isOff || wish !== null} onChange={change} />
    </Group>
  );
}

/** Asked once, because nothing on the PC brings the app back. */
function Quit() {
  const [isAsking, setAsking] = useState(false);
  if (!isAsking) return <Button kind="ghost" label={t('action.quit')} onPress={() => setAsking(true)} />;
  return (
    <Card>
      <Txt accessibilityLiveRegion="polite">{t('quit.ask')}</Txt>
      <View style={styles.answers}>
        <Button small kind="ghost" label={t('action.cancel')} onPress={() => setAsking(false)} />
        <Button small kind="destructive" label={t('action.quit')} onPress={() => disconnect('quit')} />
      </View>
    </Card>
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
