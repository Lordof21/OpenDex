// The Phone tab, for the three seconds the panel is open: what is playing, the radios, four switches, how loud, where you were,
// and four ways on. The same tiles as the taskbar's control centre (taskbar/ControlTiles.jsx). It never scrolls: "jump back in"
// takes two rows when nothing plays, so no hole is left either way.
import { useShallow } from 'zustand/react/shallow';
import React from 'react';
import { ChevronRight, FolderClosed, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { useSystemStore } from '../../state/systemStore.js';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { useWindowStore } from '../../window/windowStore.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { useLaunchStore } from '../../links/launches.js';
import { PlayingTile, RadioTiles, SwitchRow } from '../../taskbar/ControlTiles.jsx';
import { MixerRow } from '../../taskbar/MixerRow.jsx';
import ClipboardRow from '../../clipboard/ClipboardRow.jsx';
import { SwitchTile, TILE } from '../../ui/Bento.jsx';
import { isMirrorPackage } from '../../window/mirrorPackage.js';
import { FILES_PACKAGE } from '../../window/filesWindow.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { continueItems } from '../flyoutModel.js';
import { useApps } from '../useApps.js';
import ContinueGrid from '../ContinueGrid.jsx';
import { openFromPanel } from '../openFromPanel.js';

const MEDIA_STREAM = 3;
const ROW = 5;

export default function PhonePane() {
  const media = useMediaDeck();
  const opening = useFlyoutStore((s) => s.opening);
  const go = (name) => useFlyoutStore.getState().setView(name);
  // What room is left is shared out evenly between the rows (never one hole above or below 'jump back in').
  return (
    <div className="flex h-full flex-col justify-between gap-2 px-3 pb-[76px] pt-1">
      {media.active ? (
        <div className="grid h-[128px] shrink-0 grid-cols-2 gap-2">
          <PlayingTile compact media={media} onOpen={() => go('media')} />
          <div className="grid min-w-0 grid-rows-2 gap-2"><RadioTiles play={opening} onView={go} /></div>
        </div>
      ) : (
        <div className="grid h-16 shrink-0 grid-cols-2 gap-2"><RadioTiles play={opening} onView={go} /></div>
      )}
      <SwitchRow play={opening} className="h-12" />
      <MediaVolume onMixer={() => go('mixer')} />
      <Continue rows={media.active ? 1 : 2} />
      <ClipboardRow className={cn(TILE, 'h-[42px] pl-3 pr-1.5')} />
      <div className="grid h-10 shrink-0 grid-cols-2 gap-2">
        <SwitchTile row label={t('common.dosyalar')} onClick={() => openFromPanel({ package: FILES_PACKAGE })}><FolderClosed className="size-5" strokeWidth={1.8} /></SwitchTile>
        <SwitchTile
          row
          label={t('flyout.telefon_ekrani')}
          onClick={() => openFromPanel({ package: 'com.opendex.screen_mirror', display_name: t('common.telefon_ekranini_yansit') })}
        >
          <Smartphone className="size-5" strokeWidth={1.8} />
        </SwitchTile>
      </div>
    </div>
  );
}

/** The phone's media volume, and the way to every other sound. */
export function MediaVolume({ onMixer }) {
  const volume = useSystemStore((s) => s.volumeStreams.find((v) => v.id === MEDIA_STREAM));
  return (
    <div data-morph="mixer" className={cn(TILE, 'flex h-11 shrink-0 items-center gap-1 p-[2px] pr-1')}>
      <MixerRow
        pill
        icon={volume?.current === 0 ? VolumeX : Volume2}
        label={t('taskbar.medya_sesi')}
        value={volume?.current ?? 0}
        max={volume?.max ?? 1}
        disabled={!volume}
        onChange={(value) => useSystemStore.getState().setStreamVolumeLevel(MEDIA_STREAM, value)}
        className="min-w-0 flex-1 gap-1 border-b-0 py-0"
      />
      <button
        type="button"
        aria-label={`${t('flyout.mikser')} · ${t('flyout.ayrinti')}`}
        onClick={onMixer}
        className="flex h-10 shrink-0 cursor-pointer items-center gap-0.5 rounded-full pl-2.5 pr-1.5 text-[12px] font-semibold outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span data-fly="title">{t('flyout.mikser')}</span>
        <ChevronRight className="size-3.5 text-muted-foreground" />
      </button>
    </div>
  );
}

function Continue({ rows }) {
  const apps = useApps();
  const windows = useWindowStore((s) => s.windows);
  const { usage, favorites, hidden } = useLauncherStore(useShallow((s) => ({ usage: s.usage, favorites: s.favorites, hidden: s.hidden })));
  // Apps waiting for the phone are announced above the tabs and need that room.
  const crowded = useLaunchStore((s) => s.waiting.length > 0 || Boolean(s.send));
  // The mirrored screen has its own tile below.
  const items = continueItems({ windows, apps, usage, favorites, hidden, limit: rows * ROW + 1 }).filter((item) => !isMirrorPackage(item.app.package)).slice(0, rows * ROW);
  if (crowded || !items.length) return null;
  return (
    <section aria-label={t('flyout.devam_et')} className="shrink-0 py-1">
      <ContinueGrid items={items} />
    </section>
  );
}
