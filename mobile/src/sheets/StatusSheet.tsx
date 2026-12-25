import Cable from 'lucide-react-native/icons/cable';
import Hand from 'lucide-react-native/icons/hand';
import Lock from 'lucide-react-native/icons/lock';
import Monitor from 'lucide-react-native/icons/monitor';
import Moon from 'lucide-react-native/icons/moon';
import Plus from 'lucide-react-native/icons/plus';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import Wifi from 'lucide-react-native/icons/wifi';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { forgetPc, request, usePc } from '../bridge';
import { useAction } from '../components/actions';
import { t, type Key } from '../i18n';
import { reasonText } from '../lib/statusModel';
import { reasonOf, type LinkInfo } from '../protocol';
import { useLink } from '../state/link';
import { useStatus } from '../state/status';
import { size } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Row } from '../ui/parts';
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
    <Sheet open={open} onClose={onClose} title={t('sheet.title')}>
      <Now onPair={onPair} />
      <LineRow />
      <PowerRows />
      <Row icon={Hand} title={t('sheet.gestures')} onPress={() => onOpen('gestures')} />
      <Row icon={Sliders} title={t('sheet.settings')} onPress={() => onOpen('settings')} />
      <Computers onPair={onPair} />
    </Sheet>
  );
}

function Now({ onPair }: { onPair: () => void }) {
  const { status } = useStatus();
  // What "explain" would open is on the screen already.
  const { run, busy, said } = useAction({ onExplain: () => undefined, onPair });
  const { text, detail, action, hasUpdate } = status;
  return (
    <>
      <View accessibilityLiveRegion="polite">
        <Txt>{text}</Txt>
        {(said ?? detail) && <Txt role="second" tone="muted">{said ?? detail}</Txt>}
      </View>
      {action && action.name !== 'explain' && (
        <Button kind="primary" label={action.label} busy={busy} onPress={() => run(action.name)} />
      )}
      {hasUpdate && (
        <Row title={t('sheet.update_ready')}>
          <Button small label={t('action.update')} busy={busy} onPress={() => run('update')} />
        </Row>
      )}
    </>
  );
}

function LineRow() {
  const line = useLink((link) => link.line);
  const rtt = useLink((link) => link.rtt);
  if (line === null) return null;
  return (
    <Row icon={line === 'usb' ? Cable : Wifi} title={t(line === 'usb' ? 'sheet.usb' : 'sheet.wifi')}
      under={rtt === null ? undefined : t('sheet.delay', { ms: rtt })} />
  );
}

type Act = 'lock' | 'sleep';

function PowerRows() {
  const may = useLink((link) => link.link === 'CONNECTED' && link.state?.control === 'on');
  const isOpen = useLink((link) => link.state?.lock === 'open');
  const canSleep = useLink((link) => link.state?.can_sleep === true);
  if (!may) return null;
  return (
    <>
      {isOpen && <PowerRow act="lock" title="sheet.lock" icon={Lock} />}
      {canSleep && <PowerRow act="sleep" title="sheet.sleep" icon={Moon} />}
    </>
  );
}

/** The PC counts, so it goes on with the phone in a pocket. Meanwhile the row holds the way back. */
function PowerRow({ act, title, icon }: { act: Act; title: Key; icon: Icon }) {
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
  if (left === null) return <Row icon={icon} title={t(title)} under={problem ?? undefined} onPress={() => ask(act)} />;
  return (
    <Row icon={icon} title={t(title)} under={problem ?? undefined}>
      <Button small label={t('action.cancel_in', { left })} onPress={() => ask('cancel')} />
    </Row>
  );
}

function Computers({ onPair }: { onPair: () => void }) {
  const pcs = useLink((link) => link.pcs);
  const current = useLink((link) => link.pc?.id);
  return (
    <>
      <Txt role="second" tone="muted" accessibilityRole="header" style={styles.header}>{t('sheet.computers')}</Txt>
      {pcs.map((pc) => <Computer key={pc.id} pc={pc} isCurrent={pc.id === current} />)}
      <Row icon={Plus} title={t('sheet.add')} onPress={onPair} />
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
      <Row icon={Monitor} title={pc.name} under={under} onPress={isCurrent ? undefined : () => usePc(pc.id)}>
        <Button small kind="ghost" label={t('sheet.forget')} onPress={() => setAsking(true)} />
      </Row>
    );
  }
  return (
    <Row icon={Monitor} title={pc.name} under={problem ?? t('sheet.forget_ask', { name: pc.name })}>
      <Button small kind="ghost" label={t('action.cancel')} onPress={() => setAsking(false)} />
      <Button small kind="destructive" label={t('sheet.forget')} busy={busy} onPress={forget} />
    </Row>
  );
}

const styles = StyleSheet.create({ header: { marginTop: size.space[2] } });
