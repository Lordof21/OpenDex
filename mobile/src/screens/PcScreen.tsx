import More from 'lucide-react-native/icons/ellipsis-vertical';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image, PixelRatio, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { send } from '../bridge';
import { useWork } from '../components/actions';
import { AppIcon } from '../components/AppIcon';
import { Poster } from '../components/Poster';
import { PILL } from '../components/StatusPill';
import { CORNER } from '../components/TabBar';
import { t } from '../i18n';
import { inside } from '../lib/fit';
import type { PcWindow } from '../protocol';
import { canControl, useLink } from '../state/link';
import { pickWindow, usePcStore } from '../state/pc';
import { isLooking, showView, useView } from '../state/view';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';
import { LiveScreen } from './LiveScreen';
import type { ScreenProps } from './PadScreen';

const LEAST = 156;                 // dp of a card: two of them on every phone that stands
const GAP = size.space[2];
const SIDE = size.space[3];
const SHAPE = 16 / 10;
const MOST_PIXELS = 480;           // what the PC agrees to

/** The windows of the PC, and over them the one that the user has opened. */
export function PcScreen({ isActive, reserved }: ScreenProps) {
  const isLive = useView(isLooking);
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const area = { x: left, y: top, width: width - left - right, height: height - top - bottom };
  return (
    <View style={styles.screen}>
      <View importantForAccessibility={isLive ? 'no-hide-descendants' : 'auto'} style={styles.screen}>
        <WindowList isActive={isActive && !isLive} />
      </View>
      {isLive && <LiveScreen isActive={isActive} reserved={reserved} area={area} />}
      <Poster area={area} />
    </View>
  );
}

/** Pictures that stand still. Nothing is captured or encoded for them. */
function WindowList({ isActive }: { isActive: boolean }) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const refused = useView((view) => view.refused);
  const { said, fail } = useWork();
  const windows = usePcStore((pc) => pc.windows);
  const isThere = useLink(canControl);
  const [isAsking, setAsking] = useState(false);

  const columns = Math.max(2, Math.floor((width - 2 * SIDE + GAP) / (LEAST + GAP)));
  const card = Math.floor((width - 2 * SIDE - GAP * (columns - 1)) / columns);
  const pixels = Math.min(MOST_PIXELS, PixelRatio.getPixelSizeForLayoutSize(card));

  const refresh = useCallback(() => send({ t: 'win.list', thumbs: true, w: pixels }), [pixels]);
  const mayAsk = isThere && isActive;
  useEffect(() => {
    if (mayAsk) refresh();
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
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={{ padding: SIDE, paddingTop: top + PILL, paddingBottom: bottom + CORNER + size.space[4] }}
      refreshControl={<RefreshControl refreshing={isAsking} enabled={isThere} onRefresh={pull} progressViewOffset={top + PILL}
        colors={[theme.text]} progressBackgroundColor={theme.card} />}
      accessibilityActions={isThere ? [{ name: 'refresh', label: t('pc.refresh') }] : undefined}
      onAccessibilityAction={refresh}
    >
      {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite" style={styles.said}>{said}</Txt>}
      <View pointerEvents={isThere ? 'auto' : 'none'} style={[styles.grid, !isThere && styles.old]}>
        {windows?.map((window) => <WindowCard key={window.id} window={window} width={card} />)}
      </View>
      {windows?.length === 1 && <Txt role="second" tone="muted" style={styles.none}>{t('pc.none')}</Txt>}
    </ScrollView>
  );
}

function WindowCard({ window, width }: { window: PcWindow; width: number }) {
  const theme = useTheme();
  const picture = usePcStore((pc) => pc.pictures[`win:${window.id}`]);
  const isScreen = window.id === 'screen';
  const name = isScreen ? t('pc.screen') : window.app;
  const menu = isScreen ? undefined : () => pickWindow(window.id);
  const box = useRef<ViewInstance>(null);
  const [ratio, setRatio] = useState<number | null>(null);

  const open = () => {
    if (!picture || !ratio || !box.current) return showView(window, null);
    box.current.measureInWindow((x, y, wide, high) => {
      showView(window, { path: picture, from: inside(ratio, { x, y, width: wide, height: high }) });
    });
  };
  return (
    <View style={[styles.card, { width, backgroundColor: theme.card }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={isScreen ? name : `${window.title}, ${name}`}
        onPress={open} onLongPress={menu}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <View ref={box} style={[styles.picture, { backgroundColor: theme.secondary }]}>
          {picture
            ? <Image source={{ uri: `file://${picture}` }} resizeMode="contain" style={styles.whole}
                onLoad={({ nativeEvent: { source } }) => setRatio(source.width / source.height)} />
            : !isScreen && <AppIcon slot={`icon:${window.id}`} name={name} />}
        </View>
      </Pressable>
      <View style={styles.words}>
        <View style={styles.names}>
          <Txt role="second" numberOfLines={1}>{isScreen ? name : window.title}</Txt>
          {!isScreen && <Txt role="small" tone="muted" numberOfLines={1}>{name}</Txt>}
          {window.protected && <Txt role="small" tone="muted">{t('pc.protected')}</Txt>}
        </View>
        {menu && <Button small kind="ghost" icon={More} label="" says={t('pc.more', { name })} onPress={menu} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  said: { marginBottom: size.space[2], textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  old: { opacity: 0.45 },
  card: { borderRadius: size.card, overflow: 'hidden' },
  picture: { aspectRatio: SHAPE, alignItems: 'center', justifyContent: 'center' },
  whole: { width: '100%', height: '100%' },
  words: { flexDirection: 'row', alignItems: 'center', paddingLeft: size.space[2], minHeight: size.row },
  names: { flex: 1, paddingVertical: size.space[1] },
  none: { marginTop: size.space[3], textAlign: 'center' },
});
