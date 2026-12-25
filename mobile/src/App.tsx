import { useEffect } from 'react';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { setMode, startBridge } from './bridge';
import { PadScreen } from './screens/PadScreen';
import { hydrateSettings } from './state/settings';

hydrateSettings();

export default function App() {
  useEffect(startBridge, []);
  useEffect(() => setMode({ immersive: true, awake: true }), []);
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <PadScreen />
    </SafeAreaProvider>
  );
}
