// The Window tab, on one screen: which window and where it is, its sound, then the detailed controls its own Hub does not
// offer as sections that open in turn (flyout/WindowTuning.jsx). Fit, header, keep-on-top, pre-landing and locks are the
// Hub's. Settings for all windows are a sub-screen (the gear in the panel's header). Actions run in the main window.
import { useShallow } from 'zustand/react/shallow';
import React from 'react';
import { ArrowUpRight, ChevronRight, Monitor, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import { useWindowStore } from '../../window/windowStore.js';
import { selectAppForWindow, useAudioMixerStore } from '../../state/audioMixerStore.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { audioErrorText } from '../../ui/audioRouting.jsx';
import { RouteDot } from '../../ui/RouteDot.jsx';
import { effectiveRoute } from '../../state/audioMixerStore.js';
import { MixerRow } from '../../taskbar/MixerRow.jsx';
import AppIcon from '../../ui/AppIcon.jsx';
import Button from '../../ui/Button.jsx';
import { IconButton } from '../../ui/IconButton.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { sendCommand } from '../desktopMirror.js';
import { continueItems, targetWindow } from '../flyoutModel.js';
import { useApps } from '../useApps.js';
import ContinueGrid from '../ContinueGrid.jsx';
import WindowTuning from '../WindowTuning.jsx';
import { CARD, Segmented } from '../parts.jsx';

const MEDIA_STREAM = 3;

export default function WindowPane() {
  const windows = useWindowStore((s) => s.windows);
  const target = targetWindow(windows);
  if (!target) return <NoWindow />;

  const onPhone = Boolean(target.handoffToPhone);
  const place = (where) => {
    const store = useWindowStore.getState();
    if (where === 'phone' && !onPhone) store.handoffWindowToPhone(target.id);
    if (where === 'pc' && onPhone) store.reclaimWindow(target.id);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-2 px-3 pb-2 pt-2">
        <Switcher windows={windows} target={target} />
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
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
        <Sound target={target} />
        {/* The picture's settings are the DeX window's: on the phone there is none to set. Keyed by the window: a slider
            mid-way never carries over to another one. */}
        {onPhone ? <OnPhone /> : <WindowTuning key={target.id} win={target} />}
      </div>
    </div>
  );
}

function OnPhone() {
  return (
    <div className={cn(CARD, 'flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-8 text-center')}>
      <Smartphone className="size-7 text-muted-foreground" strokeWidth={1.5} />
      <p className="text-[11.5px] leading-4 text-muted-foreground">{t('flyout.telefonda_ayar_yok')}</p>
    </div>
  );
}

/** The open windows as chips (the chosen one carries its name), and what can be done to the chosen one. */
function Switcher({ windows, target }) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <div role="group" aria-label={t('flyout.pencere_sec')} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {windows.map((win) => {
          const chosen = win.id === target.id;
          return (
            <button
              key={win.id}
              type="button"
              aria-pressed={chosen}
              aria-label={win.title}
              title={win.title}
              onClick={() => useWindowStore.getState().focusWindow(win.id)}
              className={cn(
                'flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                chosen ? 'bg-muted pl-1.5 pr-3' : 'w-9 justify-center opacity-70 hover:bg-muted hover:opacity-100',
              )}
            >
              <AppIcon pkg={win.package} displayName={win.title} size={24} />
              {chosen && <span className="max-w-[128px] truncate text-[12.5px] font-semibold">{win.title}</span>}
            </button>
          );
        })}
      </div>
      <IconButton label={t('flyout.one_getir')} tooltipPosition="bottom" onClick={() => sendCommand({ type: 'reveal', id: target.id })}>
        <ArrowUpRight />
      </IconButton>
      <IconButton label={t('flyout.pencereyi_kapat')} tooltipPosition="bottom" tooltipAlign="end" danger="close" onClick={() => useWindowStore.getState().closeWindow(target.id)}>
        <X />
      </IconButton>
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
        <div className={cn(CARD, 'min-w-0 flex-1 rounded-full pl-1 pr-1.5')}>
          {onPhone ? (
            <MixerRow
              icon={Volume2}
              label={t('flyout.telefon_sesi')}
              value={phone.current}
              max={phone.max}
              onChange={(value) => useSystemStore.getState().setStreamVolumeLevel(MEDIA_STREAM, value)}
              className="gap-2 border-b-0 py-1"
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
              className="gap-2 border-b-0 py-1"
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
      {error && <p className="truncate px-2 pt-1 text-[10.5px] text-destructive" title={app.error}>{error}</p>}
    </div>
  );
}

/** Nothing open: offer what to open instead of an empty middle. */
function NoWindow() {
  const apps = useApps();
  const { usage, favorites, hidden } = useLauncherStore(useShallow((s) => ({ usage: s.usage, favorites: s.favorites, hidden: s.hidden })));
  const items = continueItems({ windows: [], apps, usage, favorites, hidden, limit: 15 });
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="pt-3 text-center">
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
