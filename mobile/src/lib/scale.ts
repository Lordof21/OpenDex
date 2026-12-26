import { createContext, useContext } from 'react';
import { useWindowDimensions } from 'react-native';

/**
 * How many pixels a dp and a line of text have on the display that the app is on now. OpenDeX changes it while the app is open.
 * React Native then lays everything out anew, but a text that says the same as before keeps the letters it was drawn with: too
 * large for its box, or too small. So a text takes this as its key and is made anew with it.
 */
const Scale = createContext('');
export const ScaleProvider = Scale.Provider;
export const useScale = (): string => useContext(Scale);

/** For the one who provides it. */
export function useScaleNow(): string {
  const { scale, fontScale } = useWindowDimensions();
  return `${scale}/${fontScale}`;
}
