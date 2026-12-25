import { Image, StyleSheet, View } from 'react-native';
import { usePcStore } from '../state/pc';
import { useTheme } from '../theme';
import { Txt } from '../ui/Txt';

type Props = {
  /** The name under which the PC sends the picture. */
  slot: string;
  name: string;
};

/** The icon of an app or of a window, and its first letter until the picture is there. */
export function AppIcon({ slot, name }: Props) {
  const theme = useTheme();
  const path = usePcStore((pc) => pc.pictures[slot]);
  if (path) return <Image source={{ uri: `file://${path}` }} style={styles.icon} />;
  return (
    <View importantForAccessibility="no-hide-descendants"
      style={[styles.icon, styles.letter, { backgroundColor: theme.secondary }]}>
      <Txt tone="muted">{[...name][0]?.toUpperCase()}</Txt>
    </View>
  );
}

const ICON = 40;

const styles = StyleSheet.create({
  icon: { width: ICON, height: ICON, borderRadius: ICON / 4 },
  letter: { alignItems: 'center', justifyContent: 'center' },
});
