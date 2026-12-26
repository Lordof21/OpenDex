import Copy from 'lucide-react-native/icons/copy';
import Globe from 'lucide-react-native/icons/globe';
import Scale from 'lucide-react-native/icons/scale';
import { useState } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { copy, setWaits, snapshot } from '../bridge';
import { HomeRow } from '../components/HomeRow';
import { shownLanguage, t, type Key } from '../i18n';
import { offers } from '../lib/pcSystem';
import { useLink } from '../state/link';
import { CHOICES, RANGE, setSetting, usePadProps, type Settings } from '../state/settings';
import { summaryText } from '../state/tips';
import { size } from '../theme';
import { Group, Heading, Row, Segment, Slider, Toggle } from '../ui/parts';
import { Sheet } from '../ui/Sheet';
import { Txt } from '../ui/Txt';
import { version } from '../../package.json';
import { NAMES } from './LanguageSheet';

const NOTICES = 'https://github.com/Lordof21/OpenDex/blob/main/THIRD_PARTY_NOTICES.md';

type Props = { open: boolean; onClose: () => void; onLanguage: () => void };

/** Every setting there is. Each counts from the next gesture on, so there is nothing to save. */
export function SettingsSheet({ open, onClose, onLanguage }: Props) {
  const canFeel = useLink(({ state }) => offers(state, 'feel'));
  return (
    <Sheet open={open} onClose={onClose} title={t('sheet.settings')}>
      <Group>
        <Speed name="pointerSpeed" title="set.pointer_speed" />
        <Speed name="scrollSpeed" title="set.scroll_speed" />
        <ScrollWay />
      </Group>
      <Group>
        <Switch name="haptics" title="set.haptics" />
        <Choice name="sideStrip" title="set.strip" />
      </Group>
      <Group>
        <Row icon={Globe} title={t('language.title')} under={NAMES[shownLanguage()]} opens onPress={onLanguage} />
        <HomeRow />
        <Waits />
      </Group>
      <Heading>{t('set.extras')}</Heading>
      <Group>
      {canFeel && <Switch name="feelDesktop" title="set.feel" under="set.feel_how" needs="haptics" />}
      <Switch name="lens" title="set.lens" under="set.lens_how" />
      </Group>
      <Heading>{t('set.advanced')}</Heading>
      <Group>
      <Switch name="linear" title="set.linear" under="set.linear_how" />
      <Switch name="tapDrag" title="set.tap_drag" under="set.tap_drag_how" />
      <Choice name="threeTap" title="set.three_tap" />
      <Switch name="dragLock" title="set.drag_lock" under="set.drag_lock_how" />
      <Switch name="gameMode" title="set.game" under="set.game_how" />
      </Group>
      <About />
    </Sheet>
  );
}

/** Kept by the native side: it has to know it before any screen is there. */
function Waits() {
  const [on, setOn] = useState(() => snapshot().app.waits);
  const change = (next: boolean) => {
    setWaits(next);
    setOn(next);
  };
  return <Toggle title={t('set.waits')} under={t('set.waits_how')} on={on} onChange={change} />;
}

type Of<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

const percent = (value: number) => t('set.percent', { value: Math.round(value * 100) });

function Speed({ name, title }: { name: keyof typeof RANGE; title: Key }) {
  const pad = usePadProps();
  return <Slider label={t(title)} value={pad[name]} range={RANGE[name]} format={percent}
    onChange={(value) => setSetting(name, value)} />;
}

type SwitchProps = { name: Of<boolean>; title: Key; under?: Key; needs?: Of<boolean> };

/** `needs`: without that one it does nothing, so it cannot be pressed. */
function Switch({ name, title, under, needs }: SwitchProps) {
  const pad = usePadProps();
  return <Toggle title={t(title)} under={under && t(under)} on={pad[name]} disabled={needs !== undefined && !pad[needs]}
    onChange={(on) => setSetting(name, on)} />;
}

function Choice<K extends keyof typeof CHOICES>({ name, title }: { name: K; title: Key }) {
  const pad = usePadProps();
  const options = CHOICES[name].map((value) => ({ value: value as Settings[K], label: t(`${title}_${value}` as Key) }));
  return <Segment label={t(title)} value={pad[name] as Settings[K]} options={options}
    onChange={(value) => setSetting(name, value)} />;
}

/** Says what happens, not what it is called: a page that is at its end already looks frozen to whoever expects the other way. */
function ScrollWay() {
  const { scrollNatural } = usePadProps();
  const way = scrollNatural ? 'phone' : 'wheel';
  return (
    <>
      <Segment label={t('set.scroll_way')} value={way} onChange={(value) => setSetting('scrollNatural', value === 'phone')}
        options={[{ value: 'phone', label: t('set.scroll_way_phone') }, { value: 'wheel', label: t('set.scroll_way_wheel') }]} />
      <Txt role="second" tone="muted" accessibilityLiveRegion="polite" style={styles.way}>{t(`set.scroll_way_${way}_does`)}</Txt>
    </>
  );
}

function About() {
  const [isCopied, setCopied] = useState(false);
  const { app } = snapshot();
  const copySummary = () => {
    copy(summaryText({ version, model: `${app.brand} ${app.model}`, sdk: app.sdk }));
    setCopied(true);
  };
  return (
    <>
      <Group>
      <Row icon={Copy} title={t('set.copy')} under={t(isCopied ? 'set.copied' : 'set.copy_how')} onPress={copySummary} />
      <Row icon={Scale} title={t('set.licences')} onPress={() => void Linking.openURL(NOTICES)} />
      </Group>
      <Txt role="second" tone="muted" style={styles.version}>{t('set.version', { version })}</Txt>
    </>
  );
}

const styles = StyleSheet.create({
  way: { paddingBottom: size.space[1] },
  version: { textAlign: 'center', marginTop: size.space[2] },
});
