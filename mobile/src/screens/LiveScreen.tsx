import Whole from 'lucide-react-native/icons/minimize';
import { useEffect, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, PixelRatio, Pressable, StyleSheet, View, type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { setMode } from '../bridge';
import { Tools, useTools } from '../components/ContextStrip';
import { Dock, useDock, WIDE, type DockPlace } from '../components/Dock';
import { KeyboardPanel, useFloatingRow, useKeyboard } from '../components/KeyboardPanel';
import { BehindNote, MirrorNote, useMirrorNote } from '../components/MirrorNote';
import { AdjustPanel, QuickAdjust, useQuickAdjust } from '../components/QuickAdjust';
import type { Place } from '../lib/fit';
import { rested, useRest } from '../lib/rest';
import { useWindowSize } from '../lib/window';
import EdgeView from '../native/EdgeNativeComponent';
import ScreenView from '../native/ScreenViewNativeComponent';
import { reasonOf } from '../protocol';
import { canControl, useLink } from '../state/link';
import { usePadProps } from '../state/settings';
import { foldBar, useTab } from '../state/tab';
import { noteGesture, noteShortcut } from '../state/tips';
import { closeView, loseView, noteFrame, noteGlass, openView, pressGlass, resizeView, useGlass, useView } from '../state/view';
import { t } from '../i18n';
import { colors, size } from '../theme';
import { Keyboard, More } from '../ui/moving';
import { Txt } from '../ui/Txt';
import type { ScreenProps } from './PadScreen';

/** The bars are on their way out while the PC is about to be asked; a phone that is being turned takes longer. */
const OPEN_MS = 60;
const TURN_MS = 150;
/** After a line that broke the PC needs a moment to let go of the last picture. */
const AGAIN_MS = 1_000;
/** Most pictures are there before anybody asks what is taking so long. */
const SLOW_MS = 700;
/** How long the size is to be read after it has changed. */
const READ_MS = 1_600;
/** How far a finger on the line at the edge comes in before it means the buttons. */
const PULL = 8;

const AnimatedScreen = Animated.createAnimatedComponent(ScreenView);

type Props = Pick<ScreenProps, 'isActive' | 'reserved'> & {
  /** Without a window only the buttons wait here, folded: to make them when one is opened took the time of six frames. */
  isLive: boolean;
  /** What the picture may use of the screen. */
  area: Place;
};

/** A window of the PC, or its whole screen, as it is now, and the fingers on it. */
export function LiveScreen({ isLive, isActive, reserved, area: { x: left, y: top, width, height: most } }: Props) {
  const window = useView((view) => view.window);
  const step = useView((view) => view.step);
  const opened = useView((view) => view.opened);
  const input = useView((view) => view.mode.input);
  const glass = useGlass((now) => now.presses);
  const hasFrame = useView((view) => view.hasFrame);
  const isBehind = useView((view) => view.isBehind);
  const isThere = useLink(canControl);
  const pad = usePadProps();
  const isUsable = isLive && isThere && step === 'live';
  // At once, and not when the PC has answered: a finger is on its way there before the picture is.
  const hasButtons = isLive && isThere;
  const keyboard = useKeyboard(isLive && isActive && step === 'live');
  const mirrored = pad.sideStrip === 'left';
  const dock = useDock({ mirrored, reserved });
  const tools = useTools();
  const [pressed, setPressed] = useState({ keyboard: 0, tools: 0 });
  const mirror = useMirrorNote();
  const isBarOpen = useTab((tabs) => tabs.isBarOpen);
  const whole = useWindowSize();
  // Nothing of it lies under the keys: with a keyboard that floats, all of the rest is to be seen.
  const row = useFloatingRow(keyboard.panel.open);
  const height = row > 0 ? Math.min(most, whole.height - row - top) : most;
  const quick = useQuickAdjust({
    isUsable: isUsable && isActive && !keyboard.panel.open, isSpoken: false, corner: dock.corner, origin: { x: left, y: top },
  });
  const isToolsOpen = hasButtons && !keyboard.panel.open && !isBarOpen && quick.kind === null && tools.isOpen;
  const buttons = useRest(
    isUsable && isActive && hasFrame && !isToolsOpen && !isBarOpen && !keyboard.panel.open && quick.kind === null, opened?.view ?? 0);
  // Out over the edge, past which nothing can be touched either.
  const away = (mirrored ? -1 : 1) * (dock.side + WIDE);
  const aside = useAnimatedStyle(() => ({ transform: [{ translateX: away * rested.value }] }));
  const { begin } = tools;
  useEffect(() => {
    if (isLive) begin();
  }, [isLive, begin]);

  const onError = (code: string) => {
    if (code === 'lost') loseView();
    else closeView(reasonOf({ code }));
  };
  const onGesture = (name: string) => {
    foldBar();
    buttons.rest();
    if (noteGlass(name)) return;
    tools.hide();                    // the finger is in the picture now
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
    <View testID="ground" pointerEvents={isLive ? 'auto' : 'none'} importantForAccessibility={isLive ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, hasFrame && styles.ground]}>
      {isLive && <Picture
        isActive={isActive}
        {...pad}
        enabled={isUsable}
        view={step === 'live' ? opened?.view ?? 0 : 0}
        // Two fingers adjust only on a pad.
        input={quick.kind === null ? input : 'mouse'}
        glass={glass}
        adjust={quick.adjust}
        onAdjust={quick.onAdjust}
        onFirstFrame={noteFrame}
        onViewError={(event) => onError(event.nativeEvent.code)}
        onPadGesture={(event) => onGesture(event.nativeEvent.name)}
        onPadNotice={(event) => onNotice(event.nativeEvent.code)}
        accessibilityLabel={window?.title}
        style={{ position: 'absolute', left, top, width, height }}
      />}
      {/* The last frame is old, or nothing that is done to it would count. The pill says why. */}
      {hasFrame && !isUsable && <View testID="old" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.old]} />}
      {isLive && (!hasFrame || isThere && step !== 'live') && (
        <Animated.View entering={FadeIn.delay(SLOW_MS)} pointerEvents="none" style={StyleSheet.absoluteFill}>
          <ActivityIndicator color={colors.pad.text} style={styles.whole} />
        </Animated.View>
      )}
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, aside]}>
      <Dock dock={dock} isFolded={!hasButtons || keyboard.panel.open} isAway={quick.isAway}
        cells={[
          { id: 'keyboard', name: 'pad.keyboard', icon: Keyboard, count: pressed.keyboard, onPress: () => {
            setPressed((was) => ({ ...was, keyboard: was.keyboard + 1 }));
            keyboard.show();
          } },
          { id: 'tools', name: 'live.tools', icon: More, count: pressed.tools, onPress: () => {
            setPressed((was) => ({ ...was, tools: was.tools + 1 }));
            tools.show();
          } },
        ]}
        panels={[
          {
            key: 'tools', isOpen: isToolsOpen,
            node: <View {...tools.touches}><Tools area={{ x: left, y: top, width, height }} bottom={dock.corner.bottom} onAdjust={() => {
              tools.hide();
              quick.open();
            }} /></View>,
          },
          { key: 'adjust', isOpen: quick.kind !== null, node: <AdjustPanel quick={quick} /> },
        ]} />
      </Animated.View>
      {buttons.isResting && <Handle dock={dock} onPress={buttons.wake} />}
      {hasFrame && <GlassNote isCalled={!buttons.isResting} place={{ top: top + size.space[2], [mirrored ? 'right' : 'left']: size.space[2] + (mirrored ? whole.width - left - width : left) }} />}
      <QuickAdjust quick={quick} />
      {mirror.isShown ? <MirrorNote /> : isUsable && isBehind && <BehindNote />}
      {isLive && <KeyboardPanel {...keyboard.panel} isPicture />}
    </View>
  );
}

/** The moving picture itself: it is asked for when this comes, and ended when it goes. */
function Picture({ isActive, ...rest }: ComponentProps<typeof AnimatedScreen> & { isActive: boolean }) {
  const onLayout = useViewSize();
  useLeave(isActive);
  return <AnimatedScreen {...rest} onLayout={onLayout} />;
}

/**
 * What is left of the buttons while they rest: a line at the edge where they went. A touch brings them back, and so does a finger that
 * pulls them in. That is Android's back gesture everywhere else on the edge, and only this place is kept from it.
 */
function Handle({ dock: { mirrored, low, base }, onPress }: { dock: DockPlace; onPress: () => void }) {
  const pull = Gesture.Pan().withTestId('live.pull').activeOffsetX(mirrored ? PULL : -PULL)
    .onStart(() => scheduleOnRN(onPress));
  return (
    <GestureDetector gesture={pull}>
    <Animated.View entering={FadeIn.delay(160).duration(160)} exiting={FadeOut.duration(80)}
      style={[styles.handle, { bottom: low + base - size.space[2], [mirrored ? 'left' : 'right']: 0 }]}>
      <EdgeView testID="live.edge" pointerEvents="none" style={StyleSheet.absoluteFill} />
      <Pressable accessibilityRole="button" accessibilityLabel={t('live.controls')} onPress={onPress}
        style={[styles.reach, { alignItems: mirrored ? 'flex-start' : 'flex-end' }]}>
        <View style={styles.line} />
      </Pressable>
    </Animated.View>
    </GestureDetector>
  );
}

/**
 * How large the picture is on this phone, while that is not its own size: when it changes, and as long as the buttons are there. A
 * touch shows all of it again.
 */
function GlassNote({ isCalled, place }: { isCalled: boolean; place: object }) {
  const tenths = useGlass((now) => now.tenths);
  const [read, setRead] = useState(10);
  useEffect(() => {
    const timer = setTimeout(() => setRead(tenths), READ_MS);
    return () => clearTimeout(timer);
  }, [tenths]);
  if (tenths <= 10 || !isCalled && read === tenths) return null;
  return (
    <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(200)} style={[styles.note, place]}>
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
  handle: { position: 'absolute' },
  reach: { width: 32, height: size.row + 2 * size.space[4], justifyContent: 'center', paddingHorizontal: size.space[0] },
  // Light with a dark rim: it is seen on a white page and on a black one.
  line: { width: 5, height: size.row, borderRadius: 3, backgroundColor: '#ffffff99', borderWidth: 1, borderColor: '#00000066' },
  glass: {
    minHeight: size.row, flexDirection: 'row', alignItems: 'center', gap: size.space[1], paddingHorizontal: size.space[2],
    borderRadius: size.row / 2, backgroundColor: colors.pad.card,
  },
});
