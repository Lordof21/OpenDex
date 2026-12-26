import { Text, type TextProps } from 'react-native';
import Animated from 'react-native-reanimated';
import { useScale } from '../lib/scale';
import { useShaded } from '../lib/shade';
import { font, useTheme, type Palette } from '../theme';

type Props = Omit<TextProps, 'role'> & {
  role?: keyof typeof font;
  tone?: 'text' | 'onText' | 'muted' | 'connected' | 'warning' | 'error';
  onPad?: boolean;
};

/** The five text roles. `lineHeight` grows with the system's font size, so nothing is cut at 200%. */
export function Txt({ role = 'body', tone = 'text', onPad, style, ...rest }: Props) {
  const theme: Palette = useTheme(onPad);
  return <Text key={useScale()} {...rest} style={[font[role], { color: theme[tone] }, style]} />;
}

/** On what stays on the glass while the pad slides away: its colour goes along. */
export function ShadedTxt({ role = 'body', style, ...rest }: Omit<Props, 'tone' | 'onPad'>) {
  const colour = useShaded('color', 'text');
  return <Animated.Text key={useScale()} {...rest} style={[font[role], style, colour]} />;
}
