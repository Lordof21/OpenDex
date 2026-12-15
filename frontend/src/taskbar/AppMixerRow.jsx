// One app in the mixer's "PC'deki uygulamalar" section: output route, PC-side level + mute,
// live meter. Reads/writes audioMixerStore only.

import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { PhoneSoundIcon } from '../ui/icons/WindowIcons.jsx';
import AppIcon from '../ui/AppIcon.jsx';
import { LevelMeter, RouteSelector, audioErrorText } from '../ui/audioRouting.jsx';
import { effectiveRoute, useAudioMixerStore } from '../state/audioMixerStore.js';
import { MixerRow } from './MixerRow.jsx';
import { usePanelLook } from './PanelShell.jsx';
import { RouteDot } from '../ui/RouteDot.jsx';
import { t } from '../i18n/index.js';

export default function AppMixerRow({ app, label }) {
  const setRoute = useAudioMixerStore((s) => s.setRoute);
  const setVolume = useAudioMixerStore((s) => s.setVolume);
  const toggleMuted = useAudioMixerStore((s) => s.toggleMuted);
  // The tray panel: the route is one round button beside the level (a click swaps, a right click or long press lists).
  const compact = usePanelLook();
  const name = label || app.package;
  const errorText = audioErrorText(app.error);

  // Handed to the phone its sound is there too — until the user picks DeX (then the level controls are back).
  const route = effectiveRoute(app);
  let phoneNote = null;
  if (route === 'phone') phoneNote = app.on_phone ? t('taskbar.telefonda_uygulama_telefona_devredildi') : t('taskbar.yalniz_telefonda_caliyor');

  return (
    <div className="border-b border-border/55 py-2 last:border-b-0" data-testid={`app-mixer-${app.package}`}>
      <div className="flex items-center gap-2">
        <AppIcon pkg={app.package} displayName={name} size={20} className="size-5" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold" title={app.package}>
          {name}
        </span>
        {!compact && (
          <RouteSelector
            value={route}
            onChange={(next) => setRoute(app.package, next)}
            label={t('taskbar.name_ses_cikisi', { name })}
          />
        )}
      </div>
      <div className={compact ? 'flex items-center gap-2' : undefined}>
      <div className="min-w-0 flex-1">
      {phoneNote ? (
        <p className="mt-1.5 flex items-center gap-1.5 pl-7 text-[10.5px] text-muted-foreground">
          <PhoneSoundIcon className="size-3" />
          {phoneNote}
        </p>
      ) : (
        <>
          <MixerRow
            icon={app.muted ? VolumeX : Volume2}
            value={Math.round((app.volume ?? 1) * 100)}
            max={100}
            onChange={(v) => setVolume(app.package, v / 100)}
            label={t('taskbar.name_ses_duzeyi', { name })}
            muted={app.muted}
            onToggleMute={() => toggleMuted(app.package)}
            className="border-b-0 py-1.5"
          />
          <LevelMeter windowIds={app.windows} className="ml-12" />
        </>
      )}
      </div>
      {compact && <RouteDot value={route} onChange={(next) => setRoute(app.package, next)} label={t('taskbar.name_ses_cikisi', { name })} className="size-9" />}
      </div>
      {errorText && (
        <p className="mt-1 pl-7 text-[10.5px] leading-snug text-destructive" title={app.error}>
          {errorText}
        </p>
      )}
    </div>
  );
}
