import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { setVolumeTarget } from '../bridge';
import { t, type Key } from '../i18n';
import type { Source } from '../protocol';
import { useLink } from '../state/link';
import { shownKind, useMedia, volumeSource } from '../state/media';
import { size, useTheme } from '../theme';
import { Txt } from '../ui/Txt';

const SHOWN_MS = 1_500;

/** The PC and the phone as a whole come without a name. */
const NAMES: Readonly<Record<string, Key>> = {
  'pc:main': 'source.main', 'phone:media': 'source.phone', 'phone:all': 'source.phone_here',
};

/** Chrome and YouTube are on the PC too, so an app of the phone says where it runs. Only the phone's own sound has no level. */
export function nameOf({ id, name, level }: Source): string {
  const known = NAMES[id];
  if (known) return t(known);
  return id.startsWith('phone:app:') ? `${name} (${level === null ? t('quick.phone') : 'OpenDeX'})` : name;
}

/** Tells the native side what the volume keys turn. Draws nothing. */
export function VolumeTarget() {
  const isAllowed = useLink(({ link, state }) => link === 'CONNECTED' && state?.control === 'on');
  const source = useMedia(volumeSource);
  const id = isAllowed ? source?.id : undefined;
  const level = source?.level ?? null;
  useEffect(() => {
    setVolumeTarget(id === undefined ? null : { id, level });
  }, [id, level]);
  useEffect(() => () => setVolumeTarget(null), []);
  return null;
}

/** Android's own display stays away when we take the key, so this one stands in for it. */
export function VolumeNote() {
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  const key = useMedia((media) => media.key);
  const source = useMedia((media) => media.items.find((item) => item.id === key?.src));
  const isAdjusting = useMedia((media) => shownKind(media) === 'volume');   // and then its readout says the same
  const [isShown, setShown] = useState(false);
  useEffect(() => {
    if (key === null) return undefined;
    setShown(true);
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [key]);
  if (!isShown || !key || !source || isAdjusting) return null;
  return (
    <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut} pointerEvents="none"
      style={[styles.note, { top: top + 56, backgroundColor: theme.card }]}>
      <Txt role="second">{t('volume.now', { name: nameOf(source), level: key.level })}</Txt>
      <View style={[styles.rail, { backgroundColor: theme.line }]}>
        <View style={[styles.fill, { backgroundColor: theme.text, width: `${key.level}%` }]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  note: {
    position: 'absolute', alignSelf: 'center', width: 220, gap: size.space[1], padding: size.space[2],
    borderRadius: size.inner,
  },
  rail: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4 },
});
