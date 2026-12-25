import Play from 'lucide-react-native/icons/play';
import { useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cancelFile, request, retryFile, send } from '../bridge';
import { useWork } from '../components/actions';
import { CORNER } from '../components/TabBar';
import { t } from '../i18n';
import { reasonText } from '../lib/statusModel';
import type { DevretItem, Reason } from '../protocol';
import { hasNews, lookedAtFiles, useFiles, type Sent } from '../state/files';
import { useLink } from '../state/link';
import { usePcStore } from '../state/pc';
import { endTips, hasEnded, useTips } from '../state/tips';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { Card, Heading, Row } from '../ui/parts';
import { Txt } from '../ui/Txt';
import type { ScreenProps } from './PadScreen';

const MOST_FILES = 10;
const PILL = 64;         // what the status takes at the top

/** Apps that go from the PC to the phone and back, and what was shared with the PC. */
export function DevretScreen({ isActive }: ScreenProps) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const mayAsk = useLink(({ link, state }) => link === 'CONNECTED' && state?.control === 'on') && isActive;
  useEffect(() => {
    if (mayAsk) send({ t: 'devret.list' });
  }, [mayAsk]);
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[styles.page, { paddingTop: top + PILL, paddingBottom: bottom + CORNER + size.space[4] }]}
    >
      <Apps />
      <Files isActive={isActive} />
      <SlideTip />
    </ScrollView>
  );
}

function Apps() {
  const isThere = useLink(({ link, state }) => link === 'CONNECTED' && state?.control === 'on');
  const opendex = useLink((link) => link.state?.opendex);
  const devret = usePcStore((pc) => pc.devret);
  if (isThere && opendex === 'off') return <Closed />;
  if (devret === null) return null;          // the status says what is in the way
  if (devret.phone !== 'this') {
    return <Card><Txt>{devret.phone === 'other' ? reasonText('other_phone') : t('devret.no_phone')}</Txt></Card>;
  }
  if (devret.items.length === 0) return <Card><Txt tone="muted">{t('devret.empty')}</Txt></Card>;

  const canMove = isThere && opendex === 'running';
  const front = devret.items.find((app) => app.front);
  const here = devret.items.filter((app) => app.where === 'pc');
  const there = devret.items.filter((app) => app.where === 'phone');
  return (
    <>
      {opendex === 'reconnecting' && (
        <Txt tone="muted" accessibilityLiveRegion="polite">{reasonText('phone_reconnecting')}</Txt>
      )}
      {front && <TakeAndGo app={front} canMove={canMove} />}
      {here.length > 0 && <Heading>{t('devret.on_pc')}</Heading>}
      {here.map((app) => <AppRow key={app.id} app={app} canMove={canMove} />)}
      {there.length > 0 && <Heading>{t('devret.on_phone')}</Heading>}
      {there.map((app) => <AppRow key={app.id} app={app} canMove={canMove} />)}
    </>
  );
}

function Closed() {
  const { run, busy, said } = useWork();
  const start = async () => {
    await request({ t: 'opendex.start' });
    return t('devret.starting');
  };
  return (
    <Card>
      <Txt>{reasonText('opendex_off')}</Txt>
      {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite">{said}</Txt>}
      <Button kind="primary" icon={Play} label={t('devret.start')} busy={busy} onPress={() => run(start)} />
    </Card>
  );
}

/** The app in front comes along and the PC is locked. A PC whose app has stayed is not locked. */
function TakeAndGo({ app, canMove }: { app: DevretItem; canMove: boolean }) {
  const { run, busy, said } = useWork();
  const [problem, setProblem] = useState<Reason | null>(null);

  const go = async () => setProblem(await run(() => request({ t: 'go' })));
  const lock = async () => {
    await request({ t: 'power', act: 'lock' });
    return t('devret.locking');
  };
  const isLocked = app.locked;
  return (
    <Card>
      <Row lead={<AppIcon app={app} />} title={t('devret.go_title')}
        under={isLocked ? reasonText('app_locked') : t('devret.go_how', { name: app.name })} />
      {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite">{said}</Txt>}
      <Button kind="primary" label={t('devret.go')} busy={busy} disabled={!canMove || isLocked} onPress={go} />
      {said && problem === 'no_window' && (
        <Button label={t('devret.lock_anyway')} busy={busy} onPress={() => run(lock)} />
      )}
    </Card>
  );
}

/** The list itself shows that it has worked: the row is in the other half. */
function AppRow({ app, canMove }: { app: DevretItem; canMove: boolean }) {
  const { run, busy, said } = useWork();
  const to = app.where === 'pc' ? 'phone' : 'pc';
  return (
    <Row lead={<AppIcon app={app} />} title={app.name}
      under={said ?? (app.locked ? reasonText('app_locked') : undefined)}>
      <Button small label={t(to === 'phone' ? 'devret.to_phone' : 'devret.to_pc')} busy={busy}
        disabled={!canMove || app.locked} onPress={() => run(() => request({ t: 'devret.move', id: app.id, to }))} />
    </Row>
  );
}

/** Its first letter until the picture is there. */
function AppIcon({ app }: { app: DevretItem }) {
  const theme = useTheme();
  const path = usePcStore((pc) => pc.pictures[app.icon]);
  if (path) return <Image source={{ uri: `file://${path}` }} style={styles.icon} />;
  return (
    <View importantForAccessibility="no-hide-descendants"
      style={[styles.icon, styles.letter, { backgroundColor: theme.secondary }]}>
      <Txt tone="muted">{[...app.name][0]}</Txt>
    </View>
  );
}

function Files({ isActive }: { isActive: boolean }) {
  const items = useFiles((files) => files.items);
  const isNew = useFiles(hasNews);
  useEffect(() => {
    if (isActive && isNew) lookedAtFiles();
  }, [isActive, isNew]);
  return (
    <>
      <Heading>{t('files.title')}</Heading>
      {items.length === 0 && <Txt role="second" tone="muted">{t('files.none')}</Txt>}
      {items.slice(0, MOST_FILES).map((item) => <FileRow key={item.id} item={item} />)}
    </>
  );
}

/** These come back with the same answer. */
const HOPELESS = ['source_lost', 'too_big'];

function FileRow({ item }: { item: Sent }) {
  const { run, said } = useWork();
  const { id, name, kind, state, code } = item;
  const show = async () => {
    await request({ t: 'file.show', file: id });
    return t('files.shown');
  };
  const again = state === 'ASK' || (state === 'FAILED' && !HOPELESS.includes(code));
  return (
    <Row title={name} under={said ?? stateText(item)}
      onPress={state === 'DONE' && kind === 'file' ? () => run(show) : undefined}>
      {again && (
        <Button small label={t(state === 'ASK' ? 'files.send' : 'action.retry')} onPress={() => retryFile(id)} />
      )}
      {state !== 'DONE' && (
        <Button small kind="ghost" onPress={() => cancelFile(id)}
          label={t(state === 'QUEUED' || state === 'SENDING' ? 'action.cancel' : 'files.delete')} />
      )}
    </Row>
  );
}

function stateText({ state, code, sent, size: whole }: Sent): string {
  switch (state) {
    case 'QUEUED': return t('files.queued');
    case 'SENDING': return t('set.percent', { value: whole > 0 ? Math.floor((100 * sent) / whole) : 0 });
    case 'DONE': return t('files.done');
    case 'ASK': return t('files.ask');
    case 'FAILED': return code === 'phone_full' ? t('files.phone_full') : reasonText(code as Reason);
  }
}

/** The bar can do more than it shows. Said here, because on the pad there are three other things to learn first. */
function SlideTip() {
  const isOver = useTips(hasEnded('tab_slide'));
  if (isOver) return null;
  return (
    <Row title={t('tip.tab_slide')}>
      <Button small kind="ghost" label={t('tip.skip')} onPress={() => endTips(['tab_slide'])} />
    </Row>
  );
}

const ICON = 40;

const styles = StyleSheet.create({
  page: { paddingHorizontal: size.space[3], gap: size.space[1] },
  icon: { width: ICON, height: ICON, borderRadius: ICON / 4 },
  letter: { alignItems: 'center', justifyContent: 'center' },
});
