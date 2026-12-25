import Exchange from 'lucide-react-native/icons/arrow-right-left';
import Monitor from 'lucide-react-native/icons/monitor';
import Touchpad from 'lucide-react-native/icons/touchpad';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { AppState, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardController, KeyboardProvider } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { addTile, send, setMode, startBridge } from './bridge';
import { SourceSheet } from './components/SourceSheet';
import { StatusPill } from './components/StatusPill';
import { CORNER, TabBar, type TabItem } from './components/TabBar';
import { VolumeNote, VolumeTarget } from './components/VolumeNote';
import { initI18n, useLanguage } from './i18n';
import { DevretScreen } from './screens/DevretScreen';
import { PadScreen, type ScreenProps } from './screens/PadScreen';
import { PcScreen } from './screens/PcScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { GesturesSheet } from './sheets/GesturesSheet';
import { SettingsSheet } from './sheets/SettingsSheet';
import { StatusSheet } from './sheets/StatusSheet';
import { WindowSheet } from './sheets/WindowSheet';
import { hasNews, hydrateFiles, useFiles } from './state/files';
import { canControl, useLink } from './state/link';
import { useMedia } from './state/media';
import { onPairUrl, usePairing } from './state/pairing';
import { usePcStore } from './state/pc';
import { hydrateSettings, useSettings } from './state/settings';
import { hydrateTab, onPadUrl, setTab, shownTab, useBack, useTab, type Tab } from './state/tab';
import { askTileOnce, hydrateTips, noteOpened, saveCounts } from './state/tips';
import { hydrateViews, isLooking, useView } from './state/view';

initI18n();
hydrateSettings();
hydrateTips();
hydrateFiles();
hydrateViews();
noteOpened();

type Screen = TabItem<Tab> & { Screen: ComponentType<ScreenProps> };

/** From left to right. */
const SCREENS: readonly Screen[] = [
  { tab: 'pad', name: 'tab.pad', icon: Touchpad, Screen: PadScreen },
  { tab: 'pc', name: 'tab.pc', icon: Monitor, Screen: PcScreen },
  { tab: 'devret', name: 'tab.devret', icon: Exchange, Screen: DevretScreen },
];
hydrateTab(SCREENS.map(({ tab }) => tab));

/** How far the screens follow a bubble that slides along the bar, in dp: the next one looks in from the side. */
const PEEK = 24;

function onUrl(url: string | null | undefined): void {
  onPadUrl(url);
  void onPairUrl(url);
}

export default function App() {
  const language = useLanguage();
  useEffect(startBridge, []);
  useEffect(() => {
    void Linking.getInitialURL().then(onUrl);
    const links = Linking.addEventListener('url', ({ url }) => onUrl(url));
    let wasAway = false;
    const states = AppState.addEventListener('change', (state) => {
      if (state !== 'active') saveCounts();
      else if (wasAway) noteOpened();
      wasAway = state !== 'active';
    });
    return () => {
      links.remove();
      states.remove();
    };
  }, []);
  return (
    <GestureHandlerRootView style={styles.whole}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <KeyboardProvider>
          <Shell key={language} />
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

type SheetName = 'status' | 'settings' | 'gestures';

function Shell() {
  const hasNoPc = useLink((link) => link.link === 'UNPAIRED');
  const isPairing = usePairing((pairing) => pairing.now.step !== 'none');
  const [isAdding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const isAdjusting = useMedia((media) => media.quick !== null);
  const isPicking = useMedia((media) => media.isListOpen);
  const hasPicked = usePcStore((pc) => pc.picked !== null);
  const isCovered = sheet !== null || isPicking || hasPicked;
  const tab = useTab(shownTab);
  const isReady = useLink(canControl);
  const isWelcome = hasNoPc || isPairing || isAdding;
  const isOnPad = tab === 'pad' && !isWelcome;
  const isLive = useView(isLooking);
  const isWhole = isOnPad || isLive;

  usePrefs();
  useSurface(isWelcome ? 'none' : isLive ? 'view' : tab);
  useEffect(() => setMode({ immersive: isWhole, awake: isWhole }), [isWhole]);
  // The digits have been accepted, or the user has gone back: either way the way to the pad is free again.
  useEffect(() => {
    if (isPairing) setAdding(false);
  }, [isPairing]);

  useEffect(() => {
    if (isOnPad && isReady) askTileOnce(addTile);
  }, [isOnPad, isReady]);

  const openSheet = (name: SheetName) => {
    void KeyboardController.dismiss();   // it would lie over the sheet
    setSheet(name);
  };
  const closeSheet = () => setSheet(null);
  const add = () => {
    closeSheet();
    setAdding(true);
  };
  if (isWelcome) return <WelcomeScreen onLeave={hasNoPc ? undefined : () => setAdding(false)} />;
  return (
    <>
      <VolumeTarget />
      <View importantForAccessibility={isCovered ? 'no-hide-descendants' : 'auto'} style={styles.whole}>
        <Screens tab={tab} isCovered={isCovered} isLive={isLive} />
        <VolumeNote />
        {/* Its place is the readout's on a phone that lies on its side, and that closes when the line is lost. */}
        {!isAdjusting && (
          <StatusPill onPad={isWhole} quiet={isLive} onOpen={() => openSheet('status')} onPair={add} />
        )}
      </View>
      <StatusSheet open={sheet === 'status'} onClose={closeSheet} onPair={add} onOpen={openSheet} />
      <SettingsSheet open={sheet === 'settings'} onClose={closeSheet} />
      <GesturesSheet open={sheet === 'gestures'} onClose={closeSheet} />
      <SourceSheet />
      <WindowSheet />
    </>
  );
}

/** Whether the PC says what can be felt. Without vibration there is nothing to say. */
function usePrefs() {
  const isThere = useLink((link) => link.link === 'CONNECTED');
  const feel = useSettings((settings) => settings.feelDesktop && settings.haptics);
  useEffect(() => {
    if (isThere) send({ t: 'prefs', feel });
  }, [isThere, feel]);
}

/** The PC knows which screen is in front, also when it has just come back. */
function useSurface(name: Tab | 'view' | 'none') {
  const isThere = useLink((link) => link.link === 'CONNECTED');
  useEffect(() => {
    if (isThere) send({ t: 'surface', name });
  }, [isThere, name]);
}

/** All of them stay in memory side by side, and one is in front. */
function Screens({ tab, isCovered, isLive }: { tab: Tab; isCovered: boolean; isLive: boolean }) {
  useBack();
  const isWhole = tab === 'pad' || isLive;
  const slide = useSharedValue(0);
  const mirrored = useSettings((settings) => settings.sideStrip === 'left');
  const active = SCREENS.findIndex((screen) => screen.tab === tab);
  const hasBar = useTab((state) => !state.isLocked);
  const isNew = useFiles(hasNews);
  return (
    <View style={styles.stage}>
      {SCREENS.map(({ tab: name, Screen }, index) => (
        <Side key={name} away={index - active} slide={slide}>
          <Screen isActive={index === active} isCovered={isCovered} reserved={hasBar && name !== 'devret' ? CORNER : 0} />
        </Side>
      ))}
      {hasBar && (
        <TabBar tabs={SCREENS} tab={tab} compact={isWhole} mirrored={mirrored} dot={isNew ? 'devret' : null}
          onChange={setTab} slide={slide} />
      )}
    </View>
  );
}

/** `away`: how many screens to the right of the one in front. */
function Side({ away, slide, children }: { away: number; slide: SharedValue<number>; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: away * width - slide.value * PEEK }] }));
  return (
    <Animated.View
      pointerEvents={away === 0 ? 'auto' : 'none'}
      importantForAccessibility={away === 0 ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, style]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({ whole: { flex: 1 }, stage: { flex: 1, overflow: 'hidden' } });
