import Keyboard from 'lucide-react-native/icons/keyboard';
import Whole from 'lucide-react-native/icons/minimize';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, PixelRatio, Pressable, StyleSheet, View, type LayoutChangeEvent,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { setMode } from '../bridge';
import { ContextStrip } from '../components/ContextStrip';
import { KeyboardPanel, useFloatingRow, useKeyboard } from '../components/KeyboardPanel';
import { Round, useButtonAreas } from '../components/PadChrome';
import { MirrorNote, useMirrorNote } from '../components/MirrorNote';
import { QuickAdjust, useQuickAdjust } from '../components/QuickAdjust';
import { CORNER } from '../components/TabBar';
import type { Place } from '../lib/fit';
import { useWindowSize } from '../lib/window';
import ScreenView from '../native/ScreenViewNativeComponent';
import { reasonOf } from '../protocol';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { useTab } from '../state/tab';
import { noteGesture, noteShortcut } from '../state/tips';
import { closeView, loseView, noteFrame, noteGlass, openView, pressGlass, resizeView, useGlass, useView } from '../state/view';
import { t } from '../i18n';
import { colors, size } from '../theme';
import { Txt } from '../ui/Txt';
import type { ScreenProps } from './PadScreen';

/** The bars are on their way out while the PC is about to be asked; a phone that is being turned takes longer. */
const OPEN_MS = 60;
const TURN_MS = 150;
/** After a line that broke the PC needs a moment to let go of the last picture. */
const AGAIN_MS = 1_000;
/** Most pictures are there before anybody asks what is taking so long. */
const SLOW_MS = 700;

const AnimatedScreen = Animated.createAnimatedComponent(ScreenView);

type Props = Pick<ScreenProps, 'isActive' | 'reserved'> & {
  /** What the picture may use of the screen. */
  area: Place;
};

/** A window of the PC, or its whole screen, as it is now, and the fingers on it. */
export function LiveScreen({ isActive, reserved, area: { x: left, y: top, width, height: most } }: Props) {
  const window = useView((view) => view.window);
  const step = useView((view) => view.step);
  const opened = useView((view) => view.opened);
  const input = useView((view) => view.mode.input);
  const glass = useGlass((now) => now.presses);
  const hasFrame = useView((view) => view.hasFrame);
  const isThere = useLink(canControl);
  const pad = usePadProps();
  const isUsable = isThere && step === 'live';
  const keyboard = useKeyboard(isActive && step === 'live');
  const mirrored = pad.sideStrip === 'left';
  const { areas: [button], corner } = useButtonAreas({ mirrored, reserved });
  const mirror = useMirrorNote();
  const isBarOpen = useTab((tabs) => tabs.isBarOpen);
  const whole = useWindowSize();
  // Nothing of it lies under the keys: with a keyboard that floats, all of the rest is to be seen.
  const row = useFloatingRow(keyboard.panel.open);
  const height = row > 0 ? Math.min(most, whole.height - row - top) : most;
  const above = { ...corner, bottom: whole.height - (button?.y ?? 0) + size.space[1] };
  const quick = useQuickAdjust({
    isUsable: isUsable && isActive && !keyboard.panel.open, isSpoken: false, corner: above, origin: { x: left, y: top },
  });
  const onLayout = useViewSize();
  useLeave(isActive);

  const onError = (code: string) => {
    if (code === 'lost') loseView();
    else closeView(reasonOf({ code }));
  };
  const onGesture = (name: string) => {
    if (noteGlass(name)) return;
    if (name === 'glass') noteGesture('glass');
    if (name === 'pinch') noteGesture('zoom');
    keyboard.noteGesture(name);
    quick.noteGesture(name);
  };
  const onNotice = (code: string) => {
    if (code === 'gesture_taken') noteShortcut();
    else if (code === 'mirrored') mirror.show();
    else quick.refuse(reasonOf({ code }));
  };
  return (
    // Until the first frame, the poster darkens the list behind it.
    <View testID="ground" style={[StyleSheet.absoluteFill, hasFrame && styles.ground]}>
      <AnimatedScreen
        {...pad}
        enabled={isUsable}
        view={step === 'live' ? opened?.view ?? 0 : 0}
        // Two fingers adjust only on a pad.
        input={quick.kind === null ? input : 'mouse'}
        glass={glass}
        adjust={quick.adjust}
        onAdjust={quick.onAdjust}
        onLayout={onLayout}
        onFirstFrame={noteFrame}
        onViewError={(event) => onError(event.nativeEvent.code)}
        onPadGesture={(event) => onGesture(event.nativeEvent.name)}
        onPadNotice={(event) => onNotice(event.nativeEvent.code)}
        accessibilityLabel={window?.title}
        style={{ position: 'absolute', left, top, width, height }}
      />
      {/* The last frame is old, or nothing that is done to it would count. The pill says why. */}
      {hasFrame && !isUsable && <View testID="old" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.old]} />}
      {(!hasFrame || isThere && step !== 'live') && (
        <Animated.View entering={FadeIn.delay(SLOW_MS)} pointerEvents="none" style={StyleSheet.absoluteFill}>
          <ActivityIndicator color={colors.pad.text} style={styles.whole} />
        </Animated.View>
      )}
      {isUsable && !keyboard.panel.open && button && (
        <>
          <Round name="pad.keyboard" icon={Keyboard} x={button.x} y={button.y} onPress={keyboard.show} />
          {quick.kind === null && !isBarOpen && (
            <ContextStrip area={{ x: left, y: top, width, height }} mirrored={mirrored} onAdjust={quick.open}
              corner={{ width: CORNER + size.space[1], height: top + height - button.y }} />
          )}
        </>
      )}
      {hasFrame && <GlassNote place={{ top: top + size.space[2], [mirrored ? 'right' : 'left']: size.space[2] + (mirrored ? whole.width - left - width : left) }} />}
      <QuickAdjust quick={quick} corner={above} mirrored={mirrored} />
      {mirror.isShown && <MirrorNote />}
      <KeyboardPanel {...keyboard.panel} isPicture />
    </View>
  );
}

/** How large the picture is on this phone, while that is not its own size. A touch shows all of it again. */
function GlassNote({ place }: { place: object }) {
  const tenths = useGlass((now) => now.tenths);
  if (tenths <= 10) return null;
  return (
    <Animated.View entering={FadeIn.duration(120)} style={[styles.note, place]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('live.whole')} onPress={pressGlass} style={styles.glass}>
        <Whole size={18} color={colors.pad.muted} />
        <Txt onPad role="second">{`×${(tenths / 10).toFixed(1)}`}</Txt>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Asks for the picture in the size of its place, once that has settled, and again after the phone was turned or the
 * line was lost. Returns the listener that learns the size.
 */
function useViewSize() {
  const step = useView((view) => view.step);
  const isThere = useLink(canControl);
  const isConnected = useLink(({ link }) => link === 'CONNECTED');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!isConnected) loseView();
  }, [isConnected]);
  useEffect(() => {
    if (!size || !isThere || step === 'opening') return undefined;
    const { w, h } = size;
    const [pause, work] = step === 'live' ? [TURN_MS, () => resizeView(w, h)]
      : [step === 'waiting' ? OPEN_MS : AGAIN_MS, () => void openView(w, h)];
    const timer = setTimeout(work, pause);
    return () => clearTimeout(timer);
  }, [size, step, isThere]);

  return ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const [w, h] = [layout.width, layout.height].map((length) => PixelRatio.getPixelSizeForLayoutSize(length));
    setSize({ w: w!, h: h! });
  };
}

/** Nothing is captured for a picture that nobody looks at. */
function useLeave(isActive: boolean) {
  useEffect(() => {
    if (!isActive) closeView();
  }, [isActive]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeView();
      return true;
    });
    const states = AppState.addEventListener('change', (state) => {
      if (state === 'background') closeView();
    });
    return () => {
      back.remove();
      states.remove();
      closeView();
      setMode({ orientation: 'auto' });        // what the strip has held belongs to the picture
    };
  }, []);
}

const styles = StyleSheet.create({
  ground: { backgroundColor: colors.pad.background },
  old: { backgroundColor: colors.pad.background, opacity: 0.6 },
  whole: { flex: 1 },
  note: { position: 'absolute' },
  glass: {
    minHeight: size.row, flexDirection: 'row', alignItems: 'center', gap: size.space[1], paddingHorizontal: size.space[2],
    borderRadius: size.row / 2, backgroundColor: colors.pad.card,
  },
});
