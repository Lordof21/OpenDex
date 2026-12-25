import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { startBridge } from './bridge';
import { colors } from './theme';

export default function App() {
  useEffect(startBridge, []);
  return <View style={styles.root} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.pad.background },
});
