import { StyleSheet, View } from 'react-native';
import { StatusPill } from '../components/StatusPill';
import PadView from '../native/PadViewNativeComponent';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { colors } from '../theme';

// Behind a condition and not an import: the release bundle then has neither the bar nor what it needs.
const TrialBar = __DEV__
  ? (require('../trial/TrialBar') as typeof import('../trial/TrialBar')).TrialBar
  : () => null;

/** The whole screen is the touchpad. Fingers never reach JavaScript; only settings go down and events come up. */
export function PadScreen() {
  const enabled = useLink(canControl);
  return (
    <View style={styles.screen}>
      <PadView {...usePadProps()} enabled={enabled} style={StyleSheet.absoluteFill} />
      <StatusPill onPad />
      <TrialBar />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.pad.background },
});
