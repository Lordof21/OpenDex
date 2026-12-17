// The sound line of the tray panel's media page: a volume pill and the round route button. The pill drives what is HEARD: the
// app's DeX level while it plays on DeX (or on both), the phone's media volume while it plays on the phone.
import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { effectiveRoute, useAudioMixerStore } from '../../state/audioMixerStore.js';
import { useSystemStore } from '../../state/systemStore.js';
import { audioErrorText } from '../../ui/audioRouting.jsx';
import { RouteDot } from '../../ui/RouteDot.jsx';
import { PILL_ROW } from '../../ui/rhythm.js';
import { cn } from '../../lib/utils.js';
import { MixerRow } from '../MixerRow.jsx';
import { t } from '../../i18n/index.js';

const MEDIA_STREAM = 3;
const ROW = 'w-full gap-1 border-b-0 py-0 [&_.mixer-level]:bg-[var(--media-ink)]';

/** `named`: several streams are on the page, so the pill says whose volume it is. */
export function SoundDock({ session, named = false }) {
  const pkg = session.package;
  const app = useAudioMixerStore((s) => (pkg ? s.apps[pkg] : null));
  const supported = useAudioMixerStore((s) => s.supported);
  const phone = useSystemStore((s) => s.volumeStreams.find((v) => v.id === MEDIA_STREAM));

  const hasWindow = Boolean(app?.windows?.length);
  const route = (hasWindow && effectiveRoute(app)) || 'phone';
  const onDex = route !== 'phone';

  /** An app without a window has no channel yet: taking it to DeX is what makes one. */
  const moveTo = async (next) => {
    const mixer = useAudioMixerStore.getState();
    if (hasWindow) {
      mixer.setRoute(pkg, next);
      return;
    }
    if (next === 'phone') return;
    const res = await mixer.transferToPc(pkg, next);
    if (!res.ok) useSystemStore.getState().pushToast?.(audioErrorText(res.error) || t('taskbar.ses_dex_e_alinamadi'));
  };

  const routable = Boolean(pkg) && (hasWindow || supported);
  if (!onDex && !phone && !routable) return null;

  return (
    <div className="flex shrink-0 items-center justify-end gap-2" data-testid="media-sound-dock">
      {onDex ? (
        <div className={cn(PILL_ROW, 'min-w-0 flex-1')}>
          <MixerRow
            key="dex"
            pill
            icon={app.muted ? VolumeX : Volume2}
            label={t('taskbar.name_ses_duzeyi', { name: session.source })}
            caption={named ? session.source : undefined}
            value={Math.round((app.volume ?? 1) * 100)}
            max={100}
            onChange={(value) => useAudioMixerStore.getState().setVolume(pkg, value / 100)}
            muted={app.muted}
            onToggleMute={() => useAudioMixerStore.getState().toggleMuted(pkg)}
            className={ROW}
          />
        </div>
      ) : phone ? (
        <div className={cn(PILL_ROW, 'min-w-0 flex-1')}>
          <MixerRow
            key="phone"
            pill
            icon={phone.current === 0 ? VolumeX : Volume2}
            label={t('flyout.telefon_sesi')}
            caption={named ? t('flyout.telefon_sesi') : undefined}
            value={phone.current}
            max={phone.max}
            onChange={(value) => useSystemStore.getState().setStreamVolumeLevel(MEDIA_STREAM, value)}
            className={ROW}
          />
        </div>
      ) : null}
      {routable && (
        <RouteDot
          value={route}
          onChange={moveTo}
          label={t('taskbar.name_ses_cikisi', { name: session.source })}
          className="size-12 border border-border/70 bg-card text-foreground shadow-xs hover:bg-accent"
        />
      )}
    </div>
  );
}

export default SoundDock;
