import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { setMode } from '../bridge';
import { Away } from '../components/Away';
import { Dock, useDock } from '../components/Dock';
import { KeyboardPanel, useKeyboard } from '../components/KeyboardPanel';
import { Lens, useLensGesture } from '../components/Lens';
import { PadChrome } from '../components/PadChrome';
import { MirrorNote, useMirrorNote } from '../components/MirrorNote';
import { AdjustPanel, QuickAdjust, useQuickAdjust } from '../components/QuickAdjust';
import { COLUMN } from '../lib/fit';
import PadView from '../native/PadViewNativeComponent';
import { reasonOf } from '../protocol';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { foldBar } from '../state/tab';
import { currentTip, noteGesture, noteShortcut, useTips } from '../state/tips';
import { useLens } from '../state/view';
import { OnPad, size } from '../theme';
import { Keyboard, Sliders } from '../ui/moving';

// Behind a condition and not an import: the release bundle then has neither the bar nor what it needs. In a development build it is
// there only when asked for (EXPO_PUBLIC_TRIAL=1 npx expo start), because it covers what a user would see.
const TrialBar = __DEV__ && process.env.EXPO_PUBLIC_TRIAL === '1'
  ? (require('../trial/TrialBar') as typeof import('../trial/TrialBar')).TrialBar
  : () => null;

const AnimatedPad = Animated.createAnimatedComponent(PadView);

export type ScreenProps = {
  /** The other screens stay in memory and do nothing. */
  isActive: boolean;
  /** A sheet lies over it. */
  isCovered: boolean;
  /** What the tab button takes of the lower corner, in dp. */
  reserved: number;
  /** The PC is not there and the user has put that screen away: the way back to it. */
  onWhy: (() => void) | null;
};

/** The whole screen is the touchpad, on the ground that App.tsx draws under all screens. Fingers never reach JavaScript; only settings go down and events come up. */
export function PadScreen({ isActive, isCovered, reserved, onWhy }: ScreenProps) {
  const isThere = useLink(canControl);
  const enabled = isThere && isActive;
  const pad = usePadProps();
  const keyboard = useKeyboard(isActive);
  const mirrored = pad.sideStrip === 'left';
  const dock = useDock({ mirrored, reserved });
  const [pressed, setPressed] = useState({ keyboard: 0, adjust: 0 });
  const [isSpoken, setSpoken] = useState(false);
  const quick = useQuickAdjust({ isUsable: enabled && !keyboard.panel.open, isSpoken, corner: dock.corner });
  const mirror = useMirrorNote();
  const isAdjusting = quick.kind !== null;
  const { progress } = useReanimatedKeyboardAnimation();
  const chrome = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  useBackSwipe(enabled && keyboard.panel.open);
  const noteLens = useLensGesture(enabled);
  const isLooking = useLens((lens) => lens.isHeld);
  const hasTip = useTips((tips) => currentTip(tips) !== null);
  // The phone's keyboard is another window, so nobody would hear of the fingers there.
  useIdle(enabled && !isCovered && !isSpoken && !hasTip && !keyboard.panel.open && !isAdjusting && !isLooking);

  const onGesture = (name: string) => {
    foldBar();
    noteGesture(name);
    keyboard.noteGesture(name);
    quick.noteGesture(name);
    noteLens(name);
  };
  const onButton = (id: string) => {
    const isKeyboard = id === 'keyboard';
    noteGesture(id);
    setPressed((was) => (isKeyboard ? { ...was, keyboard: was.keyboard + 1 } : { ...was, adjust: was.adjust + 1 }));
    if (isKeyboard) keyboard.show();
    else quick.open();
  };
  const onNotice = (code: string) => {
    if (code === 'gesture_taken') noteShortcut();
    else if (code === 'mirrored') mirror.show();
    else quick.refuse(reasonOf({ code }));
  };
  return (
    <View style={styles.screen}>
      <AnimatedPad
        {...pad}
        enabled={enabled}
        typing={keyboard.panel.open}
        buttons={keyboard.panel.open ? '' : dock.text}
        adjust={quick.adjust}
        onAdjust={quick.onAdjust}
        onPadButton={(event) => onButton(event.nativeEvent.id)}
        onPadGesture={(event) => onGesture(event.nativeEvent.name)}
        onPadNotice={(event) => onNotice(event.nativeEvent.code)}
        onPadAccess={(event) => setSpoken(event.nativeEvent.on)}
        style={StyleSheet.absoluteFill}
      />
      {/* Also while it is beside the others: to draw them in the middle of the slide would hold it up. */}
      {isThere && (
        <Animated.View pointerEvents={keyboard.panel.open ? 'none' : 'box-none'} style={[StyleSheet.absoluteFill, chrome]}
          importantForAccessibility={keyboard.panel.open ? 'no-hide-descendants' : 'auto'}>
          <PadChrome isSpoken={isSpoken} isAdjusting={isAdjusting} />
          <Dock dock={dock} isAway={quick.isAway} panels={[{ key: 'adjust', isOpen: isAdjusting, node: <AdjustPanel quick={quick} /> }]}
            cells={[
              { id: 'keyboard', name: 'pad.keyboard', icon: Keyboard, count: pressed.keyboard, onPress: isSpoken ? () => onButton('keyboard') : undefined },
              { id: 'adjust', name: 'pad.adjust', icon: Sliders, count: pressed.adjust, onPress: isSpoken ? () => onButton('adjust') : undefined },
            ]} />
        </Animated.View>
      )}
      {onWhy && <OnPad.Provider value><View style={styles.away}><Away text="away.pad" onWhy={onWhy} /></View></OnPad.Provider>}
      <QuickAdjust quick={quick} />
      <Lens />
      {mirror.isShown && <MirrorNote />}
      <TrialBar />
      <KeyboardPanel {...keyboard.panel} />
    </View>
  );
}

/** With the bars hidden the first swipe from the side would only bring them back. With the keyboard open it closes that. */
function useBackSwipe(isOn: boolean) {
  useEffect(() => {
    if (!isOn) return undefined;
    setMode({ back: true });
    return () => setMode({ back: false });
  }, [isOn]);
}

/** Nothing on the pad has to be read: its light goes down a few seconds after the last touch. */
function useIdle(isIdle: boolean) {
  useEffect(() => {
    if (!isIdle) return undefined;
    setMode({ idle: true });
    return () => setMode({ idle: false });
  }, [isIdle]);
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  away: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignSelf: 'center', width: '100%', maxWidth: COLUMN + 2 * size.space[3], padding: size.space[3] },
});
