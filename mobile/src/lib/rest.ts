import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { makeMutable, withSpring } from 'react-native-reanimated';
import { pill, settle } from '../theme';

/** How long the buttons over a live picture stay after the last touch on one of them. */
export const STAY_MS = 3_000;

/**
 * 1 while the buttons over a live picture are away at the edge: the picture has the screen, and they come when they are called. The dock
 * and the tabs' round button are one body, in two parts of the app, and both read it.
 */
export const rested = makeMutable(0);

/** What is read aloud must not go away by itself. */
function useScreenReader(): boolean {
  const [isOn, setOn] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setOn);
    const changes = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => changes.remove();
  }, []);
  return isOn;
}

/**
 * `canRest`: a picture is there, and nothing that belongs to the buttons is open. They rest at once when the finger goes into the
 * picture, and otherwise after a moment; `picture` is another one when they shall be seen anew.
 */
export function useRest(canRest: boolean, picture: number) {
  const isRead = useScreenReader();
  const [isAsleep, setAsleep] = useState(false);
  const may = canRest && !isRead;
  const isResting = may && isAsleep;
  useEffect(() => setAsleep(false), [picture]);
  useEffect(() => {
    if (!may || isAsleep) return undefined;
    const timer = setTimeout(() => setAsleep(true), STAY_MS);
    return () => clearTimeout(timer);
  }, [may, isAsleep, picture]);
  useEffect(() => {
    rested.value = withSpring(isResting ? 1 : 0, settle(isResting ? pill.back : pill.front));
  }, [isResting]);
  useEffect(() => () => {
    rested.value = 0;
  }, []);
  return { isResting, rest: useCallback(() => setAsleep(true), []), wake: useCallback(() => setAsleep(false), []) };
}
