// One stream that is NOT on the stage, as one 48 px pill row — the SAME row in the taskbar media centre's "Diğer akışlar" and in the tray
// flyout's mini player (SessionPeek). Only the ground differs (`tone`): "ink" sits on the panel's tinted surface, "glass" on the flyout's dark
// blurred card, whose own pill the row fills. Nothing else may differ — a change to the row is a change to both.
//   row      48 px: cover 40 (round) · name 12.5/600 · "artist · app" 10.5 · the play button with the track's ring (StreamTransport)
//   click    the cover and name take the stream to the stage; play acts on THIS stream only
//   hover    the name rises 4 px, the sub-line fades and the position bar takes its place (seek this stream without choosing it);
//            resting on the play button instead folds the bar away and opens previous · play · next beside it (index.css .media-row-*, .media-transport-*)
//   touch    no hover: no bar here (seek is on the stage)
import React from 'react';
import { MediaArt } from './MediaArt.jsx';
import { Equalizer } from './Equalizer.jsx';
import { Scrubber } from './Scrubber.jsx';
import { StreamTransport } from './StreamTransport.jsx';
import { useSessionClock } from './useSessionClock.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

const TONES = {
  ink: {
    title: 'text-foreground',
    sub: 'text-muted-foreground',
    focus: 'focus-visible:ring-ring',
    scrubber: undefined,
  },
  // On the flyout's card the pill is the card itself (it carries the blur); the row adds no ground of its own. (The ink row's ground is a
  // pseudo-element in index.css, so it can grow with the capsule.)
  glass: {
    title: 'text-scrim-foreground',
    sub: 'text-scrim-foreground/70',
    focus: 'focus-visible:ring-scrim-foreground',
    scrubber: 'glass',
  },
};

export function StreamRow({ session, tone = 'ink', onSelect, onToggle, onSeek, onStep, className }) {
  const clock = useSessionClock(session);
  const look = TONES[tone] || TONES.ink;
  const playing = Boolean(session.is_playing);
  const title = session.title || t('taskbar.medya');
  const artist = session.artist || t('common.android_medya');

  return (
    <div
      className={cn('media-row group/row relative flex h-12 items-center gap-2 rounded-full pl-1 pr-1 transition-colors duration-150', className)}
      data-playing={playing ? 'true' : 'false'}
      data-tone={tone}
    >
      <button
        type="button"
        onClick={() => onSelect?.(session.id)}
        className={cn('flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-full text-left outline-none focus-visible:ring-2', look.focus)}
        aria-label={t('taskbar.title_artist_ana_oynaticiya_tasi', { title, artist })}
        data-tooltip={t('taskbar.ana_oynaticiya_tasi')}
      >
        <MediaArt
          src={session.art}
          pkg={session.package}
          pending={session.artPending}
          size={40}
          iconSize={26}
          className="rounded-full shadow-sm transition-transform duration-150 ease-out group-active/row:scale-[0.96]"
        >
          {playing && (
            <span className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-scrim/70 to-transparent pb-1 pt-3" aria-hidden="true">
              <Equalizer tone="light" bars={3} playing className="h-2" />
            </span>
          )}
        </MediaArt>
        {/* Two layers of text: at rest the name and "artist · app"; under the pointer the name rises 4 px, the sub-line slides up and fades and the
            position bar takes its place (index.css .media-row-*). The row's height never changes. */}
        <span className="media-fade-text relative h-full min-w-0 flex-1">
          <span className={cn('media-row-title absolute inset-x-0 top-[7px] block truncate text-[12.5px] font-semibold leading-[17px]', look.title)}>{title}</span>
          <span className={cn('media-row-sub absolute inset-x-0 top-[25px] block truncate text-[10.5px] leading-[15px]', look.sub)}>{artist} · {session.source}</span>
        </span>
      </button>

      {/* The position bar: the select button's SIBLING (no nested interaction); it takes the sub-line's place. Left edge = row padding 4 + cover 40 +
          gap 12 = 56 px; right edge = play button 40 + gap 8 + padding 4 = 52 px. */}
      <div className="media-row-scrub absolute left-[56px] right-[52px] top-[24px]" data-testid="session-row-scrubber">
        <Scrubber
          size="sm"
          tone={look.scrubber}
          showTimes
          timesLayout="inline"
          label={t('taskbar.title_parca_konumu', { title })}
          percent={clock.percent}
          positionMs={clock.positionMs}
          durationMs={clock.durationMs}
          live={playing && !(clock.durationMs > 0)}
          onCommit={(percent) => onSeek?.(session.id, percent)}
          className="gap-2 text-[10.5px] leading-[16px]"
        />
      </div>

      <StreamTransport session={session} playing={playing} percent={clock.percent} tone={tone} onToggle={onToggle} onStep={onStep} />
    </div>
  );
}

export default StreamRow;
