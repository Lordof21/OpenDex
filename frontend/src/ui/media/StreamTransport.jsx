// A stream's play button that opens into previous · play · next on hover — ONE component for every place a stream other than the one on
// the stage is controlled: the taskbar media centre's "Diğer akışlar" rows and the tray flyout's mini player (SessionPeek).
// Motion, sizes and timing are the `.media-transport-*` rules in index.css; the context only decides what it sits next to:
//   tone="ink"    on the panel's tinted surface (a row): the capsule is a tone of the playing stream's colour, the disc is its ink
//   tone="glass"  on the dark frosted card of the flyout: the capsule and the disc are the card's own light-on-dark tints
// The host (row / card) reacts to `.media-transport:hover` itself (the row swaps its position bar for the sub-line, the card
// closes its position-bar drawer) — see index.css next to each host's rules.
import React from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

const RING_R = 14;
const RING_C = 2 * Math.PI * RING_R;

/** Previous / next of THIS stream: a 24 px slot on each side of the play button that opens in width. */
function StepButton({ dir, onClick }) {
  const label = dir < 0 ? t('common.onceki_parca') : t('common.sonraki_parca');
  const Icon = dir < 0 ? SkipBack : SkipForward;
  return (
    <span className={cn('media-transport-slot grid place-items-center', dir < 0 ? 'media-transport-slot-prev' : 'media-transport-slot-next')}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        data-tooltip={label}
        className="media-transport-step grid h-8 w-6 shrink-0 cursor-pointer place-items-center rounded-full outline-none active:[scale:0.86] focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-3 fill-current" aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * `percent` draws the track's progress as a ring around the play button (omit it for none). `session` is handed back to the
 * handlers untouched (they act on THIS stream, never on the one on the stage).
 */
export function StreamTransport({ session, playing, percent, tone = 'ink', onToggle, onStep, className }) {
  const label = playing ? t('common.duraklat') : t('common.oynat');
  const ring = Number.isFinite(percent);
  return (
    <div className={cn('media-transport relative size-10 shrink-0', className)} data-tone={tone}>
      <div className="media-transport-capsule absolute right-0 top-1/2 flex h-10 -translate-y-1/2 items-center rounded-full">
        <StepButton dir={-1} onClick={() => onStep?.(-1, session)} />
        <button
          type="button"
          onClick={() => onToggle?.(session)}
          aria-label={label}
          data-tooltip={label}
          data-tooltip-align="end"
          className="relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-150 ease-out hover:scale-105 active:scale-[0.92] focus-visible:ring-2 focus-visible:ring-ring"
        >
          {ring && (
            <svg viewBox="0 0 36 36" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
              <circle cx="18" cy="18" r={RING_R} fill="none" strokeWidth="2" className="media-transport-track" />
              <circle
                cx="18" cy="18" r={RING_R} fill="none" strokeWidth="2" strokeLinecap="round"
                className="media-transport-arc transition-[stroke-dashoffset] duration-[250ms] ease-linear"
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C * (1 - Math.min(100, Math.max(0, percent)) / 100)}
              />
            </svg>
          )}
          <span className={cn('media-transport-disc grid size-6 place-items-center rounded-full', playing && 'is-playing')}>
            {playing ? <Pause className="size-3 fill-current" aria-hidden="true" /> : <Play className="ml-px size-3 fill-current" aria-hidden="true" />}
          </span>
        </button>
        <StepButton dir={1} onClick={() => onStep?.(1, session)} />
      </div>
    </div>
  );
}

export default StreamTransport;
