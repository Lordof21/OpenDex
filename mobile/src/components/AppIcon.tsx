import { Image, StyleSheet, View } from 'react-native';
import { usePcStore } from '../state/pc';
import { useTheme } from '../theme';
import { Txt } from '../ui/Txt';

type Props = {
  /** The name under which the PC sends the picture. */
  slot: string;
  name: string;
  /** In dp. */
  wide?: number;
  onPad?: boolean;
};

/** The icon of an app or of a window, and its first letter until the picture is there. */
export function AppIcon({ slot, name, wide = 40, onPad }: Props) {
  const theme = useTheme(onPad);
  const shape = { width: wide, height: wide, borderRadius: wide / 4 };
  const path = usePcStore((pc) => pc.pictures[slot]);
  if (path) return <Image source={{ uri: `file://${path}` }} style={shape} />;
  return (
    <View importantForAccessibility="no-hide-descendants"
      style={[shape, styles.letter, { backgroundColor: theme.secondary }]}>
      <Txt role={wide < 40 ? 'small' : 'body'} tone="muted" onPad={onPad}>{[...name][0]?.toUpperCase()}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  letter: { alignItems: 'center', justifyContent: 'center' },
});
