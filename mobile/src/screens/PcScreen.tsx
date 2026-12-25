import More from 'lucide-react-native/icons/ellipsis-vertical';
import { useCallback, useEffect, useState } from 'react';
import {
  Image, PixelRatio, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { send } from '../bridge';
import { AppIcon } from '../components/AppIcon';
import { PILL } from '../components/StatusPill';
import { CORNER } from '../components/TabBar';
import { t } from '../i18n';
import type { PcWindow } from '../protocol';
import { canControl, useLink } from '../state/link';
import { pickWindow, usePcStore } from '../state/pc';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';
import type { ScreenProps } from './PadScreen';

const LEAST = 156;                 // dp of a card: two of them on every phone that stands
const GAP = size.space[2];
const SIDE = size.space[3];
const SHAPE = 16 / 10;
const MOST_PIXELS = 480;           // what the PC agrees to

/** What is open on the PC, as pictures that stand still. Nothing is captured or encoded for it. */
export function PcScreen({ isActive }: ScreenProps) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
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
  return (
    <View style={[styles.card, { width, backgroundColor: theme.card }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={isScreen ? name : `${window.title}, ${name}`}
        onPress={menu} onLongPress={menu} disabled={!menu}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <View style={[styles.picture, { backgroundColor: theme.secondary }]}>
          {picture
            ? <Image source={{ uri: `file://${picture}` }} resizeMode="contain" style={styles.whole} />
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
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  old: { opacity: 0.45 },
  card: { borderRadius: size.card, overflow: 'hidden' },
  picture: { aspectRatio: SHAPE, alignItems: 'center', justifyContent: 'center' },
  whole: { width: '100%', height: '100%' },
  words: { flexDirection: 'row', alignItems: 'center', paddingLeft: size.space[2], minHeight: size.row },
  names: { flex: 1, paddingVertical: size.space[1] },
  none: { marginTop: size.space[3], textAlign: 'center' },
});
