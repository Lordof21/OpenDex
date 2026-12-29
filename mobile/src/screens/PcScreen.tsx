import More from 'lucide-react-native/icons/ellipsis-vertical';
import Monitor from 'lucide-react-native/icons/monitor';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Image, PixelRatio, Pressable, RefreshControl, ScrollView, StyleSheet, View,
  type ViewInstance, type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { send } from '../bridge';
import { useWork } from '../components/actions';
import { AppIcon } from '../components/AppIcon';
import { Away } from '../components/Away';
import { GUTTER } from '../components/ContextStrip';
import { Poster } from '../components/Poster';
import { PILL } from '../components/StatusPill';
import { CORNER } from '../components/TabBar';
import { t } from '../i18n';
import { around, type Place, columns } from '../lib/fit';
import { misses, offers, systemOf } from '../lib/pcSystem';
import { useWindowSize } from '../lib/window';
import type { PcWindow } from '../protocol';
import { canControl, useLink } from '../state/link';
import { pickWindow, usePcStore } from '../state/pc';
import { useSettings } from '../state/settings';
import { useTab } from '../state/tab';
import { isLooking, showView, useView } from '../state/view';
import { colors, pill, settle, size, useTheme } from '../theme';
import { Txt } from '../ui/Txt';
import { LiveScreen } from './LiveScreen';
import type { ScreenProps } from './PadScreen';

const SIDE = size.space[3];
const GAP = size.space[2];
const THUMB = { width: 104, height: 65 };
const BADGE = 24;                  // the app's icon on the corner of its picture
const STILL_MS = 450;
const MOST_PIXELS = 480;           // what the PC agrees to

/** The windows of the PC, and over them the one that the user has opened. */
export function PcScreen({ isActive, reserved, onWhy }: ScreenProps) {
  const isLive = useView(isLooking);
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { width, height } = useWindowSize();
  const area = usePictureArea({ x: left, y: top, width: width - left - right, height: height - top - bottom });
  return (
    <View style={styles.screen}>
      <View importantForAccessibility={isLive ? 'no-hide-descendants' : 'auto'} style={styles.screen}>
        <WindowList isActive={isActive && !isLive} onWhy={onWhy} />
      </View>
      <LiveScreen isLive={isLive} isActive={isActive} reserved={reserved} area={area} />
      <Poster area={area} />
    </View>
  );
}

/**
 * On a phone that lies, the buttons get a strip of their own at the side of the hand, and nothing of the PC is under them. A PC's
 * screen is no smaller for it: it does not fill the glass sideways anyway.
 */
function usePictureArea(glass: Place): Place {
  const isLeft = useSettings((settings) => settings.sideStrip === 'left');
  if (glass.height >= glass.width) return glass;
  return { ...glass, x: glass.x + (isLeft ? GUTTER : 0), width: glass.width - GUTTER };
}

/** Pictures that stand still. Nothing is captured or encoded for them. */
function WindowList({ isActive, onWhy }: { isActive: boolean; onWhy: ScreenProps['onWhy'] }) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { width, height } = useWindowSize();
  const refused = useView((view) => view.refused);
  const { said, fail } = useWork();
  const windows = usePcStore((pc) => pc.windows);
  const isThere = useLink(canControl);
  const hasWindows = useLink(({ state }) => offers(state, 'windows'));
  const isHidden = useLink(({ state }) => systemOf(state) === 'macos' && misses(state, 'screen'));
  const [isAsking, setAsking] = useState(false);

  // Beside each other on a phone that lies, or the screen of the PC alone would fill the glass.
  const { isWide, side, hero } = columns({ width, height }, SIDE, GAP);
  const pixels = Math.min(MOST_PIXELS, PixelRatio.getPixelSizeForLayoutSize(hero));

  const refresh = useCallback(() => send({ t: 'win.list', thumbs: true, w: pixels }), [pixels]);
  // The bar has been opened: this is where the finger is about to go, and then the list is there already.
  const isNext = useTab((tabs) => tabs.isBarOpen);
  const mayAsk = isThere && (isActive || isNext);
  useEffect(() => {
    if (!mayAsk) return undefined;
    // Pictures that arrive while the bar opens or the screens slide would hold them up. Without a list there is no time to lose.
    if (usePcStore.getState().windows === null) {
      refresh();
      return undefined;
    }
    const timer = setTimeout(refresh, STILL_MS);
    return () => clearTimeout(timer);
  }, [mayAsk, refresh]);
  useEffect(() => setAsking(false), [windows, isThere]);
  useEffect(() => {
    if (refused !== null) fail(refused);
  }, [refused]);

  const pull = () => {
    setAsking(true);
    refresh();
  };
  return (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: side, paddingTop: top + PILL, paddingBottom: bottom + CORNER + size.space[4] }}
      refreshControl={<RefreshControl refreshing={isAsking} enabled={isThere} onRefresh={pull} progressViewOffset={top + PILL}
        colors={[theme.text]} progressBackgroundColor={theme.card} />}
      accessibilityActions={isThere ? [{ name: 'refresh', label: t('pc.refresh') }] : undefined}
      onAccessibilityAction={refresh}
    >
      {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite" style={styles.said}>{said}</Txt>}
      {onWhy && <View style={styles.away}><Away text="away.pc" onWhy={onWhy} /></View>}
      {isHidden && isThere && <Txt role="second" tone="muted" accessibilityLiveRegion="polite" style={styles.said}>{t('pc.needs_screen')}</Txt>}
      <View pointerEvents={isThere ? 'auto' : 'none'} style={[isWide && styles.beside, !isThere && styles.old]}>
        {windows?.filter(isWhole).map((window) => <WholeScreen key={window.id} window={window} width={hero} />)}
        <View style={styles.list}>
          {windows?.filter((window) => !isWhole(window)).map((window) => <WindowRow key={window.id} window={window} />)}
        </View>
      </View>
      {windows?.length === 1 && <Txt role="second" tone="muted" style={styles.none}>{t(hasWindows ? 'pc.none' : 'pc.screen_only')}</Txt>}
    </ScrollView>
  );
}

const isWhole = ({ id }: PcWindow) => id === 'screen';

/** Its last picture, and the way from there into the live one. */
function useOpen(window: PcWindow) {
  const picture = usePcStore((pc) => pc.pictures[`win:${window.id}`]);
  const box = useRef<ViewInstance>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const open = () => {
    if (!picture || !ratio || !box.current) return showView(window, null);
    box.current.measureInWindow((x, y, width, height) => {
      showView(window, { path: picture, from: around(ratio, { x, y, width, height }) });
    });
  };
  return { picture, box, ratio, setRatio, open };
}

/** As large as the glass allows and in its own shape: this is what one comes here for. */
function WholeScreen({ window, width }: { window: PcWindow; width: number }) {
  const theme = useTheme();
  const { picture, box, ratio, setRatio, open } = useOpen(window);
  return (
    <Press label={t('pc.screen')} onPress={open}>
      <View ref={box} style={[styles.hero, { width, aspectRatio: ratio ?? 16 / 9, backgroundColor: theme.secondary }]}>
        {picture && <Still path={picture} onRatio={setRatio} />}
        <View style={styles.name}>
          <Monitor size={16} color={colors.pad.text} />
          <Txt role="second" onPad>{t('pc.screen')}</Txt>
        </View>
      </View>
    </Press>
  );
}

/** The title has the whole width: it is what tells two windows of one program apart. */
function WindowRow({ window }: { window: PcWindow }) {
  const theme = useTheme();
  const { picture, box, setRatio, open } = useOpen(window);
  const { id, title, app } = window;
  const icon = usePcStore((pc) => pc.pictures[`icon:${id}`]);
  const menu = () => pickWindow(id);
  return (
    <View style={styles.row}>
      <Press label={`${title}, ${app}`} onPress={open} onLongPress={menu} style={styles.fill}>
        <View>
          <View ref={box} style={[styles.thumb, { backgroundColor: theme.secondary }]}>
            {picture ? <Still path={picture} onRatio={setRatio} /> : <AppIcon slot={`icon:${id}`} name={app} />}
          </View>
          {picture && icon && (
            <View style={[styles.badge, { backgroundColor: theme.background }]}>
              <AppIcon slot={`icon:${id}`} name={app} wide={BADGE - 6} />
            </View>
          )}
        </View>
        <View style={styles.words}>
          <Txt numberOfLines={1}>{title}</Txt>
          <Txt role="second" tone="muted" numberOfLines={1}>{app}</Txt>
          {window.protected && <Txt role="small" tone="muted">{t('pc.protected')}</Txt>}
        </View>
      </Press>
      <Pressable accessibilityRole="button" accessibilityLabel={t('pc.more', { name: app })} onPress={menu} style={styles.more}>
        <More size={20} color={theme.muted} />
      </Pressable>
    </View>
  );
}

type PressProps = { label: string; onPress: () => void; onLongPress?: () => void; style?: ViewStyle; children: ReactNode };

/** Gives way under the finger. */
function Press({ label, style, children, ...on }: PressProps) {
  const down = useSharedValue(0);
  const give = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.03 * down.value }] }));
  const move = (to: number) => () => {
    down.value = withSpring(to, settle(pill.front));
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} {...on} onPressIn={move(1)} onPressOut={move(0)}
      style={style && styles.grow}>
      <Animated.View style={[style, give]}>{children}</Animated.View>
    </Pressable>
  );
}

/** The last picture stays until the next one can be drawn: a list that is looked at again does not flicker. */
function Still({ path, onRatio }: { path: string; onRatio: (ratio: number) => void }) {
  const [shown, setShown] = useState<string | null>(null);
  return (shown === null || shown === path ? [path] : [shown, path]).map((one) => (
    <Image key={one} testID="still" source={{ uri: `file://${one}` }} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}
      onLoad={one !== path ? undefined : ({ nativeEvent: { source } }) => {
        setShown(one);
        onRatio(source.width / source.height);
      }} />
  ));
}

const styles = StyleSheet.create({
  away: { paddingBottom: GAP },
  screen: { flex: 1 },
  said: { marginBottom: size.space[2], textAlign: 'center' },
  beside: { flexDirection: 'row', gap: GAP, alignItems: 'flex-start' },
  list: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', marginTop: size.space[1] },
  old: { opacity: 0.45 },
  hero: { borderRadius: size.card, overflow: 'hidden' },
  name: {
    position: 'absolute', left: size.space[1], bottom: size.space[1], height: 32, flexDirection: 'row', alignItems: 'center',
    gap: size.space[1], paddingHorizontal: size.space[2], borderRadius: 16, backgroundColor: '#000000b3',
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
  fill: { flexDirection: 'row', alignItems: 'center', gap: GAP, paddingVertical: size.space[1] },
  thumb: { ...THUMB, borderRadius: size.inner, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute', right: -6, bottom: -6, width: BADGE, height: BADGE, borderRadius: 8, alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flex: 1 },
  more: { width: size.row, height: size.row, marginRight: -size.space[2], alignItems: 'center', justifyContent: 'center' },
  none: { marginTop: size.space[3], textAlign: 'center' },
});
