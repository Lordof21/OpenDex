import Playing from 'lucide-react-native/icons/audio-lines';
import { useShallow } from 'zustand/react/shallow';
import { t } from '../i18n';
import { clock } from '../lib/format';
import { chosen, listOf, livePosition, pick, showList, shownKind, useMedia, type Item, type Kind } from '../state/media';
import { useTheme } from '../theme';
import { Group, Row } from '../ui/parts';
import { Sheet } from '../ui/Sheet';
import { nameOf } from './VolumeNote';

const close = () => showList(false);

/** Whose volume, or which video. */
export function SourceSheet() {
  const kind = useMedia(shownKind) ?? 'volume';
  const isOpen = useMedia((media) => media.isListOpen);
  return (
    <Sheet open={isOpen} onClose={close} title={t(kind === 'volume' ? 'quick.volume' : 'quick.video')}>
      <Group><Sources kind={kind} /></Group>
    </Sheet>
  );
}

function Sources({ kind }: { kind: Kind }) {
  const theme = useTheme();
  const items = useMedia(useShallow(listOf(kind)));
  const now = useMedia((media) => chosen(kind)(media)?.id);
  return items.map((item) => (
    <Row key={item.id} title={nameOf(item)} under={underOf(kind, item)} isChosen={item.id === now}
      onPress={() => {
        pick(kind, item.id);
        close();
      }}>
      {item.playing && <Playing size={18} color={theme.connected} />}
    </Row>
  ));
}

function underOf(kind: Kind, item: Item): string {
  const side = t(item.side === 'pc' ? 'quick.pc' : 'quick.phone');
  const pos = livePosition(item);
  const state = kind === 'volume'
    ? item.level === null ? t('quick.unknown') : t('set.percent', { value: item.level })
    : item.video?.live ? t('quick.live') : pos === null ? null : clock(pos);
  return state === null ? side : `${side} · ${state}`;
}
