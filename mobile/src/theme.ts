import { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';

export type Palette = Readonly<{
  background: string;
  card: string;
  /** A sheet, and what belongs together on it or on a page. */
  sheet: string;
  group: string;
  /** Text and the primary button's fill. */
  text: string;
  /** Text on the primary button. */
  onText: string;
  /** The secondary button's fill. */
  secondary: string;
  muted: string;
  line: string;
  connected: string;
  warning: string;
  error: string;
}>;

const light: Palette = {
  background: '#efefed',
  card: '#fcfcfc',
  sheet: '#efefed',
  group: '#fcfcfc',
  text: '#121212',
  onText: '#f6f6f4',
  secondary: '#e4e4e1',
  muted: '#55554f',
  line: '#dededa',
  connected: '#1d6f55',
  warning: '#85580a',
  error: '#b8352a',
};

const dark: Palette = {
  background: '#0e0e0e',
  card: '#191919',
  sheet: '#131313',
  group: '#1f1f1f',
  text: '#ededeb',
  onText: '#111111',
  secondary: '#2a2a2a',
  muted: '#a9a9a5',
  line: '#2e2e2e',
  connected: '#6fd3b0',
  warning: '#e8bd62',
  error: '#f2725f',
};

/** The desktop's mono palette (`palette-mono` in frontend/src/index.css). On the pad, black pixels stay off. */
export const colors = { light, dark, pad: { ...dark, background: '#000000' } } as const;

/** What lies over the pad or a live picture is dark like those, whatever the phone is set to. */
export const OnPad = createContext(false);

export function useTheme(onPad?: boolean): Palette {
  const scheme = useColorScheme();
  const isOver = useContext(OnPad);
  if (onPad ?? isOver) return colors.pad;
  return scheme === 'dark' ? colors.dark : colors.light;
}

export const size = { row: 48, card: 16, inner: 12, space: [4, 8, 12, 16, 24] } as const;

/** Part of the app itself (app.config.ts), so the first frame has them. */
const words = 'Manrope';

export const font = {
  title: { fontSize: 20, lineHeight: 28, fontWeight: '600', fontFamily: words },
  body: { fontSize: 16, lineHeight: 24, fontFamily: words },
  second: { fontSize: 14, lineHeight: 20, fontFamily: words },
  small: { fontSize: 12, lineHeight: 16, fontFamily: words },
  mono: { fontSize: 14, lineHeight: 20, fontWeight: '500', fontFamily: 'IBM Plex Mono' },
} as const;

/** C71: the desktop's spring, and the seconds in which the front and back edge of a sliding pill settle. */
export const spring = { stiffness: 420, damping: 32, mass: 0.9 } as const;
export const pill = { front: 0.24, back: 0.38 } as const;
/** For `withSpring`: at rest after this long, without going past the end. Also for gestures, which run on the UI thread. */
export const settle = (seconds: number) => {
  'worklet';
  return { duration: seconds * 1_000, dampingRatio: 1 };
};

const MM_PER_INCH = 25.4;

/** Millimetres to dp. `dpi` is the panel's real one: Android's density buckets are up to 20% off. */
export function mm(length: number, dpi: number, pixelsPerDp: number): number {
  return ((length / MM_PER_INCH) * dpi) / pixelsPerDp;
}
