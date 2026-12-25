import type { ComponentType } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { size, useTheme, type Palette } from '../theme';
import { Txt } from './Txt';

/** An icon of lucide-react-native, imported by its own file: the whole set would be in the app otherwise. */
export type Icon = ComponentType<{ size?: number; color?: string }>;

type Kind = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';

type Props = {
  label: string;
  /** For a screen reader, where the label is only a sign. */
  says?: string;
  onPress: () => void;
  /** At most one `primary` on a screen. */
  kind?: Kind;
  small?: boolean;
  icon?: Icon;
  busy?: boolean;
  /** Not now; the reason stands beside it. */
  disabled?: boolean;
  onPad?: boolean;
};

const look = (kind: Kind, theme: Palette) => {
  switch (kind) {
    case 'primary': return { fill: theme.text, words: theme.onText, line: 'transparent' };
    case 'secondary': return { fill: theme.secondary, words: theme.text, line: 'transparent' };
    case 'outline': return { fill: 'transparent', words: theme.text, line: theme.line };
    case 'ghost': return { fill: 'transparent', words: theme.text, line: 'transparent' };
    case 'destructive': return { fill: 'transparent', words: theme.error, line: theme.line };
  }
};

/** While it is busy it cannot be pressed, and it keeps its width: the words only become invisible. */
export function Button({ label, says = label, onPress, kind = 'secondary', small, icon: Sign, busy = false, disabled = false, onPad }: Props) {
  const { fill, words, line } = look(kind, useTheme(onPad));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={says}
      accessibilityState={{ busy, disabled: busy || disabled }}
      disabled={busy || disabled}
      hitSlop={small ? (size.row - SMALL) / 2 : 0}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button, small && styles.small, { backgroundColor: fill, borderColor: line, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.words, busy && styles.hidden]}>
        {Sign && <Sign size={18} color={words} />}
        {label !== '' && <Txt role="second" onPad={onPad} style={[styles.label, { color: words }]}>{label}</Txt>}
      </View>
      {busy && <ActivityIndicator style={StyleSheet.absoluteFill} color={words} />}
    </Pressable>
  );
}

const SMALL = 40;

const styles = StyleSheet.create({
  button: {
    minHeight: size.row, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderRadius: size.row,
    paddingHorizontal: size.space[4], paddingVertical: size.space[1],
  },
  small: { minHeight: SMALL, paddingHorizontal: size.space[3], paddingVertical: size.space[0] },
  words: { flexDirection: 'row', alignItems: 'center', gap: size.space[1] },
  hidden: { opacity: 0 },
  label: { fontWeight: '600', textAlign: 'center', flexShrink: 1 },
});
