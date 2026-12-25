import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { setMode } from '../bridge';
import { KeyboardPanel, useKeyboard } from '../components/KeyboardPanel';
import { Lens, useLensGesture } from '../components/Lens';
import { PadChrome, useButtonAreas } from '../components/PadChrome';
import { QuickAdjust, useQuickAdjust } from '../components/QuickAdjust';
import PadView from '../native/PadViewNativeComponent';
import { reasonOf } from '../protocol';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { currentTip, noteGesture, noteShortcut, useTips } from '../state/tips';
import { useLens } from '../state/view';
import { colors } from '../theme';

// Behind a condition and not an import: the release bundle then has neither the bar nor what it needs.
const TrialBar = __DEV__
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

/** The whole screen is the touchpad. Fingers never reach JavaScript; only settings go down and events come up. */
export function PadScreen({ isActive, isCovered, reserved }: ScreenProps) {
  const enabled = useLink(canControl) && isActive;
  const pad = usePadProps();
  const keyboard = useKeyboard(isActive);
  const mirrored = pad.sideStrip === 'left';
  const { areas, corner, text } = useButtonAreas({ mirrored, reserved });
  const [isSpoken, setSpoken] = useState(false);
  const quick = useQuickAdjust({ isUsable: enabled && !keyboard.panel.open, isSpoken });
  const isAdjusting = quick.kind !== null;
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
    else quick.refuse(reasonOf({ code }));
  };
  return (
    <View style={styles.screen}>
      <AnimatedPad
        {...pad}
        enabled={enabled}
        buttons={text}
        adjust={quick.adjust}
        onAdjust={quick.onAdjust}
        onPadButton={(event) => onButton(event.nativeEvent.id)}
        onPadGesture={(event) => onGesture(event.nativeEvent.name)}
        onPadNotice={(event) => onNotice(event.nativeEvent.code)}
        onPadAccess={(event) => setSpoken(event.nativeEvent.on)}
        style={StyleSheet.absoluteFill}
      />
      {enabled && !keyboard.panel.open && (
        <PadChrome areas={areas} isSpoken={isSpoken} isAdjusting={isAdjusting} onButton={onButton} />
      )}
      <QuickAdjust quick={quick} corner={corner} mirrored={mirrored} />
      <Lens />
      <TrialBar />
      <KeyboardPanel {...keyboard.panel} />
    </View>
  );
}

/** Nothing on the pad has to be read: its light goes down a few seconds after the last touch. */
function useIdle(isIdle: boolean) {
  useEffect(() => {
    if (!isIdle) return undefined;
    setMode({ idle: true });
    return () => setMode({ idle: false });
  }, [isIdle]);
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.pad.background } });
