import Cable from 'lucide-react-native/icons/cable';
import Globe from 'lucide-react-native/icons/globe';
import Lock from 'lucide-react-native/icons/lock';
import Monitor from 'lucide-react-native/icons/monitor';
import Scan from 'lucide-react-native/icons/scan-qr-code';
import Phone from 'lucide-react-native/icons/smartphone';
import Alert from 'lucide-react-native/icons/triangle-alert';
import Wifi from 'lucide-react-native/icons/wifi';
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Image, ScrollView, StatusBar, StyleSheet, useColorScheme, View } from 'react-native';
import Animated, {
  Easing, FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HomeRow } from '../components/HomeRow';
import { shownLanguage, t } from '../i18n';
import { reasonDetail, reasonText } from '../lib/statusModel';
import type { Reason } from '../protocol';
import { onPairUrl, pairWith, stopPairing, usePairing } from '../state/pairing';
import { LanguageSheet, NAMES } from '../sheets/LanguageSheet';
import { font, size, useTheme } from '../theme';
import { Button, type Icon } from '../ui/Button';
import { Card, Segment } from '../ui/parts';
import { Txt } from '../ui/Txt';
import { ScanScreen } from './ScanScreen';

/**
 * What stands here while no PC is there: the two ways to one, each with its steps, and what has to be pressed within
 * the thumb's reach. Then how the pairing goes. `onLeave` is missing while there is no PC to go back to.
 */
export function WelcomeScreen({ onLeave }: { onLeave?: () => void }) {
  const isDark = useColorScheme() === 'dark';
  return (
    <>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <Steps onLeave={onLeave} />
    </>
  );
}

function Steps({ onLeave }: { onLeave?: () => void }) {
  const now = usePairing((pairing) => pairing.now);
  const [isScanning, setScanning] = useState(false);
  const [way, setWay] = useState<Way>('air');
  const [isChoosing, setChoosing] = useState(false);
  const leave = now.step === 'none' ? onLeave : stopPairing;

  useEffect(() => {
    if (!leave) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  if (isScanning) {
    return (
      <ScanScreen onClose={() => setScanning(false)}
        onLink={(url) => {
          setScanning(false);
          void onPairUrl(url, true);
        }} />
    );
  }
  const scan = () => setScanning(true);
  switch (now.step) {
    case 'none':
      return (
        <>
          <Page foot={<>
            <Safe way={way} />
            {way === 'air' && <Button kind="primary" icon={Scan} label={t('welcome.scan')} onPress={scan} />}
            {leave && <Button kind="ghost" label={t('action.close')} onPress={leave} />}
          </>}>
            <Begin way={way} onWay={setWay} onLanguage={() => setChoosing(true)} />
          </Page>
          <LanguageSheet open={isChoosing} onClose={() => setChoosing(false)} />
        </>
      );
    case 'confirm':
      return (
        <Page isCentred foot={<>
          <Button kind="primary" label={t('action.connect')} onPress={() => void pairWith(now.url)} />
          <Button kind="ghost" label={t('action.cancel')} onPress={stopPairing} />
        </>}>
          <Tile icon={Monitor} />
          <Txt role="title" style={styles.middle}>{t('welcome.confirm')}</Txt>
          <Txt tone="muted" style={styles.middle}>{t('welcome.confirm_how')}</Txt>
        </Page>
      );
    case 'asking':
      return (
        <Page isCentred foot={<Button label={t('action.cancel')} onPress={stopPairing} />}>
          {now.digits === null ? <Reaching /> : <Digits digits={now.digits} />}
        </Page>
      );
    case 'failed':
      return (
        <Page isCentred foot={<>
          <Button kind="primary" icon={Scan} label={t('welcome.again')} onPress={scan} />
          <Button kind="ghost" label={t('action.close')} onPress={stopPairing} />
        </>}>
          <Failed reason={now.reason} />
        </Page>
      );
  }
}

/** What is read scrolls when the letters are large; what is pressed always stands at the bottom. */
function Page({ children, foot, isCentred }: { children: ReactNode; foot: ReactNode; isCentred?: boolean }) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.whole, { backgroundColor: theme.background, paddingBottom: bottom + size.space[3] }]}>
      <ScrollView style={styles.whole} showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.page, isCentred && styles.centre, { paddingTop: top + size.space[4] }]}>
        <Animated.View entering={FadeIn.duration(200)} accessibilityLiveRegion={isCentred ? 'polite' : 'none'}
          style={[styles.column, isCentred ? styles.state : styles.begin]}>
          {children}
        </Animated.View>
      </ScrollView>
      <View style={[styles.column, styles.foot]}>{foot}</View>
    </View>
  );
}

// --- how it begins ---

type Way = 'air' | 'cable';

const STEPS = {
  air: ['welcome.step1', 'welcome.step2', 'welcome.step3'],
  cable: ['welcome.usb_step1', 'welcome.step1', 'welcome.usb_step3'],
} as const;

type BeginProps = { way: Way; onWay: (way: Way) => void; onLanguage: () => void };

function Begin({ way, onWay, onLanguage }: BeginProps) {
  const theme = useTheme();
  return (
    <>
      <View style={styles.top}>
        <Image source={require('../../assets/mark.png')} tintColor={theme.text} accessible={false} style={styles.mark} />
        <Language onPress={onLanguage} />
      </View>
      <View style={styles.words}>
        <Txt role="title" accessibilityRole="header" style={styles.title}>{t('welcome.title')}</Txt>
        <Txt tone="muted">{t('welcome.lead')}</Txt>
      </View>
      <Segment label={t('welcome.way')} value={way} onChange={onWay}
        options={[{ value: 'air', label: t('welcome.qr') }, { value: 'cable', label: t('welcome.usb') }]} />
      <Card>
        <Animated.View key={way} entering={FadeIn.duration(200)}>
          <View style={styles.picture}><Between way={way} /></View>
          {STEPS[way].map((words, index) => (
            <Step key={words} number={index + 1} words={t(words)} isLast={index === STEPS[way].length - 1} />
          ))}
        </Animated.View>
      </Card>
      <HomeRow />
    </>
  );
}

/** Says which one it is in its own words, so it is found also by whoever cannot read the rest. */
function Language({ onPress }: { onPress: () => void }) {
  const name = NAMES[shownLanguage()] ?? '';
  return <Button small icon={Globe} label={name} says={`${t('language.title')}: ${name}`} onPress={onPress} />;
}

/** The phone, the PC, and what is between them. */
function Between({ way }: { way: Way }) {
  const theme = useTheme();
  const Sign = way === 'air' ? Wifi : Cable;
  return (
    <View style={styles.beside}>
      <Tile icon={Phone} isInCard />
      <View style={[styles.link, { backgroundColor: theme.line }]} />
      <Sign size={24} color={theme.connected} />
      <View style={[styles.link, { backgroundColor: theme.line }]} />
      <Tile icon={Monitor} isInCard />
    </View>
  );
}

function Step({ number, words, isLast }: { number: number; words: string; isLast: boolean }) {
  const theme = useTheme();
  return (
    <View accessible style={styles.step}>
      <View style={styles.rail}>
        <View style={[styles.number, { backgroundColor: theme.secondary }]}>
          <Txt role="second" style={styles.strong}>{number}</Txt>
        </View>
        {!isLast && <View style={[styles.line, { backgroundColor: theme.line }]} />}
      </View>
      <Txt style={[styles.stepWords, !isLast && styles.above]}>{words}</Txt>
    </View>
  );
}

/** By cable nothing has to be pressed here: the PC does the rest. */
function Safe({ way }: { way: Way }) {
  const theme = useTheme();
  return (
    <View style={styles.safe}>
      {way === 'air' && <Lock size={14} color={theme.muted} />}
      <Txt role="small" tone="muted" style={styles.safeWords}>{t(way === 'air' ? 'welcome.safe' : 'welcome.usb_wait')}</Txt>
    </View>
  );
}

// --- how it goes on ---

const WAY = 72;
const DOT = 8;

/** The phone looks for the PC: a dot runs from one to the other. */
function Reaching() {
  const theme = useTheme();
  const at = useSharedValue(0);
  useEffect(() => {
    at.value = withRepeat(withTiming(1, { duration: 1_100, easing: Easing.inOut(Easing.cubic) }), -1);
  }, [at]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.sin(at.value * Math.PI), transform: [{ translateX: at.value * (WAY - DOT) }],
  }));
  return (
    <>
      <View style={styles.beside}>
        <Tile icon={Phone} />
        <View style={styles.way}>
          <View style={[styles.track, { backgroundColor: theme.line }]} />
          <Animated.View style={[styles.dot, { backgroundColor: theme.connected }, style]} />
        </View>
        <Tile icon={Monitor} />
      </View>
      <Txt role="title" style={styles.middle}>{t('welcome.asking')}</Txt>
      <Txt tone="muted" style={styles.middle}>{t('welcome.asking_how')}</Txt>
    </>
  );
}

/** They are typed at the PC, which does not show them: so the PC takes this phone and no other that has read the code. */
function Digits({ digits }: { digits: string }) {
  const theme = useTheme();
  return (
    <>
      <View accessible accessibilityLabel={[...digits].join(' ')} style={styles.beside}>
        {[...digits].map((digit, index) => (
          <View key={index} style={[styles.digit, { backgroundColor: theme.card }]}>
            <Txt role="mono" maxFontSizeMultiplier={1.3} style={styles.digitWords}>{digit}</Txt>
          </View>
        ))}
      </View>
      <Txt style={styles.middle}>{t('welcome.type')}</Txt>
    </>
  );
}

function Failed({ reason }: { reason: Reason }) {
  const detail = reasonDetail(reason);
  return (
    <>
      <Tile icon={Alert} isWarning />
      <Txt role="title" style={styles.middle}>{reasonText(reason)}</Txt>
      {detail && <Txt tone="muted" style={styles.middle}>{detail}</Txt>}
    </>
  );
}

function Tile({ icon: Sign, isWarning, isInCard }: { icon: Icon; isWarning?: boolean; isInCard?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: isInCard ? theme.secondary : theme.card }]}>
      <Sign size={28} color={isWarning ? theme.warning : theme.text} />
    </View>
  );
}

const NUMBER = 28;

const styles = StyleSheet.create({
  whole: { flex: 1 },
  page: { flexGrow: 1, paddingBottom: size.space[4] },
  centre: { justifyContent: 'center' },
  column: { width: '100%', maxWidth: 480, alignSelf: 'center', paddingHorizontal: size.space[4] },
  begin: { gap: size.space[3] },
  state: { gap: size.space[3], alignItems: 'center' },
  foot: { gap: size.space[1], paddingTop: size.space[2] },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mark: { width: 56, height: 56 },
  words: { gap: size.space[1], marginBottom: size.space[1] },
  title: { fontSize: 28, lineHeight: 36 },
  strong: { fontWeight: '600' },
  step: { flexDirection: 'row', gap: size.space[2] },
  rail: { alignItems: 'center' },
  number: { minWidth: NUMBER, minHeight: NUMBER, borderRadius: NUMBER / 2, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 2, borderRadius: 1, marginVertical: size.space[0] },
  stepWords: { flex: 1, paddingTop: 2 },
  above: { paddingBottom: size.space[3] },
  picture: { paddingVertical: size.space[2], marginBottom: size.space[2] },
  link: { width: 24, height: 2, borderRadius: 1 },
  safe: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: size.space[1], paddingBottom: size.space[1] },
  safeWords: { flexShrink: 1 },
  beside: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: size.space[1] },
  middle: { textAlign: 'center' },
  tile: { width: 64, height: 64, borderRadius: size.card, alignItems: 'center', justifyContent: 'center' },
  way: { width: WAY, height: DOT, justifyContent: 'center' },
  track: { height: 2, borderRadius: 1 },
  dot: { position: 'absolute', left: 0, width: DOT, height: DOT, borderRadius: DOT / 2 },
  digit: { minWidth: 60, minHeight: 72, borderRadius: size.inner, alignItems: 'center', justifyContent: 'center' },
  digitWords: { ...font.mono, fontSize: 36, lineHeight: 44 },
});
