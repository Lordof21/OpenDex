import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLink } from '../state/link';
import { size, useTheme } from '../theme';
import { Txt } from '../ui/Txt';

/** Which PC, and whether it is there: a full dot or a hollow one, so that the colour does not say it alone. */
export function StatusPill({ onPad }: { onPad?: boolean }) {
  const theme = useTheme(onPad);
  const { top } = useSafeAreaInsets();
  const name = useLink((link) => link.pc?.name ?? 'OpenDeX');
  const isThere = useLink((link) => link.link === 'CONNECTED');
  return (
    <View pointerEvents="none" style={[styles.pill, { top: top + size.space[1], backgroundColor: theme.card }]}>
      <View
        testID="dot"
        style={[styles.dot, isThere
          ? { backgroundColor: theme.connected }
          : { borderColor: theme.muted, borderWidth: 1.5 }]}
      />
      <Txt role="second" onPad={onPad} numberOfLines={1} style={styles.name}>{name}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
    gap: size.space[1], paddingHorizontal: size.space[3], paddingVertical: size.space[1], borderRadius: size.row,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { maxWidth: 200 },
});
