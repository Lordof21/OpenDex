import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { setMode } from '../bridge';
import { KeyboardPanel, useKeyboard } from '../components/KeyboardPanel';
import { Lens, useLensGesture } from '../components/Lens';
import { PadChrome, useButtonAreas } from '../components/PadChrome';
import { MirrorNote, useMirrorNote } from '../components/MirrorNote';
import { QuickAdjust, useQuickAdjust } from '../components/QuickAdjust';
import PadView from '../native/PadViewNativeComponent';
import { reasonOf } from '../protocol';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { currentTip, noteGesture, noteShortcut, useTips } from '../state/tips';
import { useLens } from '../state/view';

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
};

/** The whole screen is the touchpad, on the ground that App.tsx draws under all screens. Fingers never reach JavaScript; only settings go down and events come up. */
export function PadScreen({ isActive, isCovered, reserved }: ScreenProps) {
  const isThere = useLink(canControl);
  const enabled = isThere && isActive;
  const pad = usePadProps();
  const keyboard = useKeyboard(isActive);
  const mirrored = pad.sideStrip === 'left';
  const { areas, corner, text } = useButtonAreas({ mirrored, reserved });
  const [isSpoken, setSpoken] = useState(false);
  const quick = useQuickAdjust({ isUsable: enabled && !keyboard.panel.open, isSpoken, corner });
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
    noteGesture(name);
    keyboard.noteGesture(name);
    quick.noteGesture(name);
    noteLens(name);
  };
  const onButton = (id: string) => {
    noteGesture(id);
    if (id === 'keyboard') keyboard.show();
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
        buttons={keyboard.panel.open ? '' : text}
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
          <PadChrome areas={areas} isSpoken={isSpoken} isAdjusting={isAdjusting} onButton={onButton} />
        </Animated.View>
      )}
      <QuickAdjust quick={quick} corner={corner} mirrored={mirrored} />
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

const styles = StyleSheet.create({ screen: { flex: 1 } });
