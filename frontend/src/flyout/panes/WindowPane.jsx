// The Window tab: the window in front, drawn as it is, with the quick choice of how close its content is; where it is, its sound, and what
// can be done to it. All of its picture settings are one page further, the very page of the taskbar's DeX panel (flyout/WindowSettings).
// Fit, header, keep-on-top, pre-landing and locks are the window's own Hub's. Actions run in the main window.
import { useShallow } from 'zustand/react/shallow';
import React from 'react';
import { ArrowUpRight, ChevronRight, Monitor, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import { useWindowStore } from '../../window/windowStore.js';
import { effectiveRoute, selectAppForWindow, useAudioMixerStore } from '../../state/audioMixerStore.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useLiveSettings } from '../../settings/liveSettings.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { audioErrorText } from '../../ui/audioRouting.jsx';
import { RouteDot } from '../../ui/RouteDot.jsx';
import { MixerRow } from '../../taskbar/MixerRow.jsx';
import AppIcon from '../../ui/AppIcon.jsx';
import Button from '../../ui/Button.jsx';
import { PRESS, TILE } from '../../ui/Bento.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { isMirrorPackage } from '../../window/mirrorPackage.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { sendCommand } from '../desktopMirror.js';
import { continueItems, targetWindow } from '../flyoutModel.js';
import { useApps } from '../useApps.js';
import ContinueGrid from '../ContinueGrid.jsx';
import { WindowChips, WindowTile } from '../WindowSettings.jsx';
import { Segmented } from '../parts.jsx';

const MEDIA_STREAM = 3;
const ACTION = cn(TILE, PRESS, 'flex h-11 min-w-0 items-center justify-center gap-2 px-3 text-[12px] font-semibold hover:bg-accent/50');

export default function WindowPane() {
  const windows = useWindowStore((s) => s.windows);
  const live = useLiveSettings() || {};
  const target = targetWindow(windows);
  if (!target) return <NoWindow />;

  const onPhone = Boolean(target.handoffToPhone);
  const place = (where) => {
    const store = useWindowStore.getState();
    if (where === 'phone' && !onPhone) store.handoffWindowToPhone(target.id);
    if (where === 'pc' && onPhone) store.reclaimWindow(target.id);
  };

  return (
    <div className="flex h-full flex-col gap-2 px-3 pb-[76px] pt-1">
      {/* The picture's settings are the DeX window's: on the phone there is none to set. */}
      {onPhone
        ? <OnPhone windows={windows} target={target} />
        : <WindowTile key={target.id} win={target} windows={windows} live={live} onOpen={() => useFlyoutStore.getState().setView('window')} />}
      {/* The phone's own screen has no other place to be. */}
      {!isMirrorPackage(target.package) && (
        <div className={cn(TILE, 'shrink-0 p-1.5')}>
          <Segmented
            ink
            label={t('flyout.konum')}
            value={onPhone ? 'phone' : 'pc'}
            onChange={place}
            options={[
              { value: 'pc', label: t('flyout.bilgisayarda'), icon: Monitor },
              { value: 'phone', label: t('flyout.telefonda'), icon: Smartphone },
            ]}
          />
        </div>
      )}
      <Sound target={target} />
      <div className="grid shrink-0 grid-cols-2 gap-2">
        <button type="button" onClick={() => sendCommand({ type: 'reveal', id: target.id })} className={ACTION}>
          <ArrowUpRight className="size-4 shrink-0" strokeWidth={1.9} /><span className="truncate">{t('flyout.one_getir')}</span>
        </button>
        <button type="button" onClick={() => useWindowStore.getState().closeWindow(target.id)} className={cn(ACTION, 'hover:text-destructive')}>
          <X className="size-4 shrink-0" strokeWidth={1.9} /><span className="truncate">{t('flyout.pencereyi_kapat')}</span>
        </button>
      </div>
    </div>
  );
}

function OnPhone({ windows, target }) {
  return (
    <div className={cn(TILE, 'flex min-h-0 flex-1 flex-col gap-2 p-2.5')}>
      {windows.length > 1 && <WindowChips windows={windows} target={target} />}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center">
        <span className="relative">
          <AppIcon pkg={target.package} displayName={target.title} size={52} />
          <span aria-hidden="true" className="absolute -bottom-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground"><Smartphone className="size-3.5" /></span>
        </span>
        <p className="text-[15px] font-semibold tracking-[-0.01em]">{target.title}</p>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t('flyout.telefonda_ayar_yok')}</p>
      </div>
    </div>
  );
}

/** One line: how loud, and (the round button) where. With the sound on the phone the slider is the phone's media volume. */
function Sound({ target }) {
  const app = useAudioMixerStore((s) => s.apps[target.package] ?? selectAppForWindow(target.id)(s));
  const phone = useSystemStore((s) => s.volumeStreams.find((v) => v.id === MEDIA_STREAM));
  const { setRoute, setVolume, toggleMuted } = useAudioMixerStore.getState();
  const route = app ? effectiveRoute(app) : null;
  const onPhone = route === 'phone' || (!app && Boolean(target.handoffToPhone));
  if (onPhone ? !phone : !app) return null;
  const error = audioErrorText(app?.error);
  return (
    <div className="shrink-0">
      <div className="flex items-center gap-2">
        <div className={cn(TILE, 'min-w-0 flex-1 p-[3px] pr-1.5')}>
          {onPhone ? (
            <MixerRow
              icon={Volume2}
              label={t('flyout.telefon_sesi')}
              value={phone.current}
              max={phone.max}
              onChange={(value) => useSystemStore.getState().setStreamVolumeLevel(MEDIA_STREAM, value)}
              pill
              className="gap-1.5 border-b-0 py-0"
            />
          ) : (
            <MixerRow
              icon={app.muted ? VolumeX : Volume2}
              label={t('taskbar.name_ses_duzeyi', { name: target.title })}
              value={Math.round((app.volume ?? 1) * 100)}
              max={100}
              onChange={(value) => setVolume(app.package, value / 100)}
              muted={app.muted}
              onToggleMute={() => toggleMuted(app.package)}
              pill
              className="gap-1.5 border-b-0 py-0"
            />
          )}
        </div>
        {app && <RouteDot value={route} onChange={(next) => setRoute(app.package, next)} label={t('taskbar.name_ses_cikisi', { name: target.title })} />}
      </div>
      {/* Both at once has a timing to tune: it lives in the mixer. */}
      {route === 'both' && (
        <button type="button" onClick={() => useFlyoutStore.getState().setView('mixer')} className="mt-1 flex cursor-pointer items-center gap-1 rounded-xl px-2 text-[11px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {t('flyout.esitleme_mikserde')}
          <ChevronRight className="size-3" />
        </button>
      )}
      {error && <p className="truncate px-2 pt-1 text-[11px] text-destructive" title={app.error}>{error}</p>}
    </div>
  );
}

/** Nothing open: offer what to open instead of an empty middle. */
function NoWindow() {
  const apps = useApps();
  const { usage, favorites, hidden } = useLauncherStore(useShallow((s) => ({ usage: s.usage, favorites: s.favorites, hidden: s.hidden })));
  const items = continueItems({ windows: [], apps, usage, favorites, hidden, limit: 15 });
  return (
    <div className="flex h-full flex-col justify-center gap-4 px-3 pb-[76px]">
      <div className="text-center">
        <p className="text-[13px] font-semibold">{t('flyout.acik_pencere_yok')}</p>
        <p className="mt-0.5 text-[11.5px] text-muted-foreground">{t('flyout.acik_pencere_yok_ipucu')}</p>
      </div>
      <ContinueGrid items={items} />
      <Button size="sm" variant="outline" className="shrink-0 self-center rounded-full" onClick={() => useFlyoutStore.getState().setTab('apps')}>
        {t('flyout.uygulamalara_git')}
      </Button>
    </div>
  );
}
