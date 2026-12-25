import { StyleSheet, View } from 'react-native';
import { colors } from './theme';

export default function App() {
  return <View style={styles.root} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.pad.background },
});
