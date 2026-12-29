import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { AppState, Linking, StatusBar, StyleSheet, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardController, KeyboardProvider } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { addTile, askForNotices, send, setMode, startBridge } from './bridge';
import { usePeeks } from './components/peeks';
import { SourceSheet } from './components/SourceSheet';
import { StatusPill } from './components/StatusPill';
import { CORNER, TabBar, type TabItem } from './components/TabBar';
import { VolumeNote, VolumeTarget } from './components/VolumeNote';
import { ConnectionScreen } from './screens/ConnectionScreen';
import { DevretScreen } from './screens/DevretScreen';
import { PadScreen, type ScreenProps } from './screens/PadScreen';
import { PcScreen } from './screens/PcScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { GesturesSheet } from './sheets/GesturesSheet';
import { LanguageSheet } from './sheets/LanguageSheet';
import { SettingsSheet } from './sheets/SettingsSheet';
import { StatusSheet } from './sheets/StatusSheet';
import { WindowSheet } from './sheets/WindowSheet';
import { useDrifting } from './lib/drift';
import { useOutage } from './lib/outage';
import { ScaleProvider, useScaleNow } from './lib/scale';
import { covered, page, useShaded } from './lib/shade';
import { noteWindow } from './lib/window';
import { hasNews, hydrateFiles, useFiles } from './state/files';
import { hydrateLanguage, useLanguage } from './state/language';
import { canControl, useLink } from './state/link';
import { useMedia } from './state/media';
import { onPairUrl, usePairing } from './state/pairing';
import { usePcStore } from './state/pc';
import { hydrateSettings, useSettings } from './state/settings';
import { hydrateTab, onPadUrl, setTab, shownTab, useBack, useTab, type Tab } from './state/tab';
import { askNoticesOnce, askTileOnce, hydrateTips, noteOpened, saveCounts } from './state/tips';
import { OnPad, pill, settle } from './theme';
import { useShallow } from 'zustand/react/shallow';
import { closeView, hydrateViews, isLooking, useView } from './state/view';
import { Exchange, Monitor, Touchpad } from './ui/moving';

hydrateLanguage();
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

/** How far the screens step back behind the list of a held tab. */
const BLUR = 14;
const BEHIND = 0.97;
const SETTLED_MS = 40;

function onUrl(url: string | null | undefined): void {
  onPadUrl(url);
  void onPairUrl(url);
}

export default function App() {
  const language = useLanguage();
  const scale = useScaleNow();
  const [isAdding, setAdding] = useState(false);   // outlives a change of the language, which draws all of it anew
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
    <GestureHandlerRootView style={styles.whole} onLayout={noteWindow}>
      <ScaleProvider value={scale}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <KeyboardProvider>
          <Shell key={language} isAdding={isAdding} setAdding={setAdding} />
        </KeyboardProvider>
      </SafeAreaProvider>
      </ScaleProvider>
    </GestureHandlerRootView>
  );
}

type SheetName = 'status' | 'settings' | 'gestures' | 'language';

function Shell({ isAdding, setAdding }: { isAdding: boolean; setAdding: (is: boolean) => void }) {
  const hasNoPc = useLink((link) => link.link === 'UNPAIRED');
  const isPairing = usePairing((pairing) => pairing.now.step !== 'none');
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const isAdjusting = useMedia((media) => media.quick !== null);
  const isPicking = useMedia((media) => media.isListOpen);
  const hasPicked = usePcStore((pc) => pc.picked !== null);
  const tab = useTab(shownTab);
  const isReady = useLink(canControl);
  const isWelcome = hasNoPc || isPairing || isAdding;
  const isOnPad = tab === 'pad' && !isWelcome;
  const isLive = useView(isLooking);
  const outage = useOutage(useLink(useShallow(({ link, reason, isEnded }) => ({ link, reason, isEnded }))));
  // Put away by the user, to look at what is still there: until the PC has been back.
  const [isPutAway, setPutAway] = useState(false);
  const isOut = outage !== null && !isPutAway && !isWelcome;
  useEffect(() => {
    if (outage === null) setPutAway(false);
  }, [outage]);
  useEffect(() => {
    if (isOut) void KeyboardController.dismiss();
  }, [isOut]);
  const isCovered = sheet !== null || isPicking || hasPicked || isOut;
  const putAway = useCallback(() => setPutAway(true), []);
  const showOutage = useCallback(() => setPutAway(false), []);
  const onWhy = outage !== null && isPutAway ? showOutage : null;
  const isWhole = (isOnPad || isLive) && !isOut;
  const scheme = useColorScheme();

  const isLearning = useTab((state) => state.isLearning);
  usePrefs(isWhole || isLearning);
  useSurface(isWelcome ? 'none' : isLive ? 'view' : tab);
  const isStill = useAfterSlide(isWhole, isLive);
  useEffect(() => setMode({ immersive: isStill, awake: isStill, back: isLive }), [isStill, isLive]);
  // The digits have been accepted, or the user has gone back: either way the way to the pad is free again.
  useEffect(() => {
    if (isPairing) setAdding(false);
  }, [isPairing, setAdding]);

  useEffect(() => {
    if (!isOnPad || !isReady) return;
    askNoticesOnce(askForNotices);
    askTileOnce(addTile);
  }, [isOnPad, isReady]);

  const openSheet = useCallback((name: SheetName) => {
    void KeyboardController.dismiss();   // it would lie over the sheet
    setSheet(name);
  }, []);
  const closeSheet = () => setSheet(null);
  const add = () => {
    closeSheet();
    setAdding(true);
  };
  if (isWelcome) return <WelcomeScreen onLeave={hasNoPc ? undefined : () => setAdding(false)} />;
  return (
    <>
      {/* The pad and the live picture are black whatever the phone is set to; there the bar only shows when it is pulled in.
          React Native shows it when it first draws this, so it has to know as well. */}
      <StatusBar hidden={isStill} barStyle={isStill || scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <VolumeTarget />
      <View importantForAccessibility={isCovered ? 'no-hide-descendants' : 'auto'} style={styles.whole}>
        <Screens tab={tab} isCovered={isCovered} isLive={isLive} onWhy={onWhy} openSheet={openSheet} />
        <VolumeNote />
        {/* Its place is the readout's on a phone that lies on its side, and that closes when the line is lost. */}
        {!isAdjusting && !isOut && (
          <StatusPill onPad={isWhole} quiet={isLive} onOpen={() => openSheet('status')} onPair={add} />
        )}
      </View>
      {isOut && (
        <ConnectionScreen key={outage.kind} outage={outage} onLeave={putAway} onPair={add} onOther={() => openSheet('status')} />
      )}
      <OnPad.Provider value={isWhole}>
      <StatusSheet open={sheet === 'status'} onClose={closeSheet} onPair={add} onOpen={openSheet} />
      <SettingsSheet open={sheet === 'settings'} onClose={closeSheet} onLanguage={() => openSheet('language')} />
      <LanguageSheet open={sheet === 'language'} onClose={closeSheet} />
      <GesturesSheet open={sheet === 'gestures'} onClose={closeSheet} />
      <SourceSheet />
      <WindowSheet />
      </OnPad.Provider>
    </>
  );
}

/**
 * `value` once the screens stand still. When Android's bars come or go it lays out the whole window, which would hold up a
 * slide for several frames. A live picture does not slide, and needs its place at once.
 */
function useAfterSlide(value: boolean, isLive: boolean): boolean {
  const [late, setLate] = useState(value);
  const wasLive = useRef(isLive);
  const isAtOnce = isLive || wasLive.current;
  useEffect(() => {
    if (isLive) wasLive.current = true;
    const timer = setTimeout(() => {
      wasLive.current = isLive;
      setLate(value);
    }, pill.back * 1_000 + SETTLED_MS);
    return () => clearTimeout(timer);
  }, [value, isLive]);
  return isAtOnce ? value : late;
}

/**
 * Whether the PC says what can be felt. Without vibration there is nothing to say. And whether a touchpad is in front: then the PC
 * keeps the phone's own shortcuts for three fingers off, which the app itself may not do.
 */
function usePrefs(isPad: boolean) {
  const own = useInFront() && isPad;
  const isThere = useLink((link) => link.link === 'CONNECTED');
  const feel = useSettings((settings) => settings.feelDesktop && settings.haptics);
  useEffect(() => {
    if (isThere) send({ t: 'prefs', feel, own });
  }, [isThere, feel, own]);
}

/** False as soon as another app, or the home screen, is there. */
function useInFront(): boolean {
  const [isInFront, setInFront] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const states = AppState.addEventListener('change', (state) => setInFront(state !== 'background'));
    return () => states.remove();
  }, []);
  return isInFront;
}

/** The PC knows which screen is in front, also when it has just come back. */
function useSurface(name: Tab | 'view' | 'none') {
  const isThere = useLink((link) => link.link === 'CONNECTED');
  useEffect(() => {
    if (isThere) send({ t: 'surface', name });
  }, [isThere, name]);
}

/** All of them stay in memory side by side, and one is in front. */
function Screens({ tab, isCovered, isLive, onWhy, openSheet }: {
  tab: Tab; isCovered: boolean; isLive: boolean; onWhy: (() => void) | null; openSheet: (name: 'settings' | 'gestures') => void;
}) {
  useBack();
  useDrifting();
  const isWhole = tab === 'pad' || isLive;
  const mirrored = useSettings((settings) => settings.sideStrip === 'left');
  const active = SCREENS.findIndex((screen) => screen.tab === tab);
  const hasBar = useTab((state) => !state.isLocked);
  const isNew = useFiles(hasNews);
  const [begins] = useState(active);
  useEffect(() => {
    page.value = begins;
  }, [begins]);
  useEffect(() => {
    page.value = withSpring(active, settle(pill.back));
  }, [active]);
  useEffect(() => {
    covered.value = withSpring(isLive ? 1 : 0, settle(pill.back));
  }, [isLive]);
  const ground = useShaded('backgroundColor', 'background');
  const peek = usePeeks(openSheet);
  const depth = useSharedValue(0);
  const [isBehind, setBehind] = useState(false);
  const step = useCallback((isOpen: boolean) => {
    setBehind(isOpen);
    depth.value = withTiming(isOpen ? 1 : 0, { duration: 200 });
  }, [depth]);
  // A picture that moves is a surface of its own, which cannot be blurred.
  const behind = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - (1 - BEHIND) * depth.value }],
    filter: isLive || depth.value === 0 ? [] : [{ blur: BLUR * depth.value }],
  }));
  const change = (next: Tab) => {
    if (isLive) closeView();             // the PC's tab leads from a window back to the list
    if (next !== tab) setTab(next);
  };
  return (
    <Animated.View style={[styles.stage, ground]}>
      <Animated.View collapsable={false} importantForAccessibility={isBehind ? 'no-hide-descendants' : 'auto'}
        style={[styles.whole, behind]}>
        {SCREENS.map(({ tab: name, Screen }, index) => (
          <Side key={name} index={index} isFront={index === active}>
            <Screen isActive={index === active} isCovered={isCovered || isBehind} onWhy={onWhy}
              reserved={hasBar && name !== 'devret' ? CORNER : 0} />
          </Side>
        ))}
      </Animated.View>
      {hasBar && (
        <TabBar tabs={SCREENS} tab={tab} compact={isWhole} mirrored={mirrored} dot={isNew ? 'devret' : null}
          onChange={change} peek={peek} onPeek={step} />
      )}
    </Animated.View>
  );
}

/** In parts of its own width, and not in dp: those are the old ones for a moment while the phone is turned. */
function Side({ index, isFront, children }: { index: number; isFront: boolean; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: `${(index - page.value) * 100}%` }] }));
  return (
    <Animated.View
      pointerEvents={isFront ? 'auto' : 'none'}
      importantForAccessibility={isFront ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, style]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({ whole: { flex: 1 }, stage: { flex: 1, overflow: 'hidden' } });
