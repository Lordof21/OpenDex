import { Text, type TextProps } from 'react-native';
import { font, useTheme, type Palette } from '../theme';

type Props = Omit<TextProps, 'role'> & {
  role?: keyof typeof font;
  tone?: 'text' | 'onText' | 'muted' | 'connected' | 'warning' | 'error';
  onPad?: boolean;
};

/** The five text roles. `lineHeight` grows with the system's font size, so nothing is cut at 200%. */
export function Txt({ role = 'body', tone = 'text', onPad = false, style, ...rest }: Props) {
  const theme: Palette = useTheme(onPad);
  return <Text {...rest} style={[font[role], { color: theme[tone] }, style]} />;
}
