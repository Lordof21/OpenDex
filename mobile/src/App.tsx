import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardController, KeyboardProvider } from 'react-native-keyboard-controller';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { setMode, startBridge } from './bridge';
import { StatusPill } from './components/StatusPill';
import { initI18n } from './i18n';
import { PadScreen } from './screens/PadScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { StatusSheet } from './sheets/StatusSheet';
import { useLink } from './state/link';
import { onPairUrl, usePairing } from './state/pairing';
import { hydrateSettings } from './state/settings';
import { hydrateTips } from './state/tips';

initI18n();
hydrateSettings();
hydrateTips();

export default function App() {
  useEffect(startBridge, []);
  useEffect(() => {
    void Linking.getInitialURL().then(onPairUrl);
    const subscription = Linking.addEventListener('url', ({ url }) => void onPairUrl(url));
    return () => subscription.remove();
  }, []);
  return (
    <GestureHandlerRootView style={styles.whole}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <KeyboardProvider>
          <Shell />
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Shell() {
  const hasNoPc = useLink((link) => link.link === 'UNPAIRED');
  const isPairing = usePairing((pairing) => pairing.now.step !== 'none');
  const [isAdding, setAdding] = useState(false);
  const [isSheetOpen, setSheetOpen] = useState(false);
  const isWelcome = hasNoPc || isPairing || isAdding;

  useEffect(() => setMode({ immersive: !isWelcome, awake: !isWelcome }), [isWelcome]);
  // The digits have been accepted, or the user has gone back: either way the way to the pad is free again.
  useEffect(() => {
    if (isPairing) setAdding(false);
  }, [isPairing]);

  const openSheet = () => {
    void KeyboardController.dismiss();   // it would lie over the sheet
    setSheetOpen(true);
  };
  const add = () => {
    setSheetOpen(false);
    setAdding(true);
  };
  if (isWelcome) return <WelcomeScreen onLeave={hasNoPc ? undefined : () => setAdding(false)} />;
  return (
    <>
      <View importantForAccessibility={isSheetOpen ? 'no-hide-descendants' : 'auto'} style={styles.whole}>
        <PadScreen />
        <StatusPill onPad onOpen={openSheet} onPair={add} />
      </View>
      <StatusSheet open={isSheetOpen} onClose={() => setSheetOpen(false)} onPair={add} />
    </>
  );
}

const styles = StyleSheet.create({ whole: { flex: 1 } });
