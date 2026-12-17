// The mini player of a stream that is NOT on the page, under its tab: previous/play/next and the position bar, one click each,
// without choosing the stream (its cover and name do that). At rest it is the name and the buttons; under the pointer the card
// grows downwards by the position bar, which gets a row of its own (`media-peek` in index.css) — the buttons do not move. Opens on hover (after a short rest, so crossing the tabs opens
// nothing) or keyboard focus. Dark frosted glass in both themes: what is behind it is a cover, which can be white or black,
// and it must not be mistaken for the page's own player.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { MediaArt } from '../../ui/media/MediaArt.jsx';
import { Scrubber } from '../../ui/media/Scrubber.jsx';
import { useSessionClock } from '../../ui/media/useSessionClock.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

const OPEN_AFTER_MS = 120;
/** Long enough to cross the gap between the tab and the card. */
const CLOSE_AFTER_MS = 260;

export function usePeek() {
  const [id, setId] = useState(null);
  const timer = useRef(null);
  const shown = useRef(null);
  shown.current = id;
  const over = useRef(false);
  const held = useRef(false);
  const release = useRef(null);

  const close = useCallback(() => {
    clearTimeout(timer.current);
    setId(null);
  }, []);
  const open = useCallback((next) => {
    over.current = true;
    clearTimeout(timer.current);
    if (shown.current !== null) setId(next); // already open: the next tab is immediate
    else timer.current = setTimeout(() => setId(next), OPEN_AFTER_MS);
  }, []);
  const leave = useCallback(() => {
    over.current = false;
    clearTimeout(timer.current);
    if (!held.current) timer.current = setTimeout(() => setId(null), CLOSE_AFTER_MS);
  }, []);
  const stay = useCallback(() => {
    over.current = true;
    clearTimeout(timer.current);
  }, []);
  // A seek drag may wander off the card: it stays until the button is up.
  const hold = useCallback(() => {
    held.current = true;
    release.current?.();
    const up = () => {
      release.current?.();
      if (!over.current) leave();
    };
    release.current = () => {
      held.current = false;
      release.current = null;
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [leave]);

  useEffect(() => () => {
    clearTimeout(timer.current);
    release.current?.();
  }, []);

  return { id, open, leave, stay, hold, close };
}

const ROUND = 'grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-[transform,background-color] duration-150 ease-out active:scale-[0.92] focus-visible:ring-2 focus-visible:ring-scrim-foreground';

export function SessionPeek({ session, peek, onSelect, onToggle, onStep, onSeek }) {
  const reduce = useReducedMotion();
  const clock = useSessionClock(session);
  const playing = Boolean(session.is_playing);
  const title = session.title || t('taskbar.medya');
  const artist = session.artist || session.source;
  const label = playing ? t('common.duraklat') : t('common.oynat');

  return (
    <motion.div
      role="group"
      aria-label={`${session.source}: ${title}`}
      initial={reduce ? false : { opacity: 0, y: -6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      onPointerEnter={peek.stay}
      onPointerLeave={peek.leave}
      onPointerDownCapture={peek.hold}
      onFocus={peek.stay}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) peek.leave(); }}
      onKeyDown={(event) => {
        // The panel's shortcuts (N, P, J, L...) belong to the stream on the page, not to this one.
        event.stopPropagation();
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        peek.close();
      }}
      // Beside the tab list, not in it (the list scrolls and would clip it); spans the cover, under the tabs and the back button.
      className="media-peek absolute -left-11 right-0 top-full mt-2 origin-top rounded-2xl bg-scrim/55 p-2.5 text-scrim-foreground shadow-[0_10px_30px_-8px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-scrim-foreground/[0.14] backdrop-blur-xl"
      data-testid="media-session-peek"
    >
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => { peek.close(); onSelect?.(session.id); }}
          aria-label={t('taskbar.title_artist_ana_oynaticiya_tasi', { title, artist })}
          className="flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-scrim-foreground"
        >
          <MediaArt src={session.art} pkg={session.package} pending={session.artPending} size={48} iconSize={30} className="rounded-xl ring-scrim-foreground/15" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-[18px]">{title}</span>
            <span className="block truncate text-[11px] leading-[16px] text-scrim-foreground/70">{artist}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => onStep?.(-1, session)}
          aria-label={t('common.onceki_parca')}
          className={cn(ROUND, 'hover:bg-scrim-foreground/[0.16]')}
        >
          <SkipBack className="size-[18px] fill-current" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onToggle?.(session)}
          aria-label={label}
          className={cn(ROUND, 'bg-scrim-foreground/[0.16] hover:bg-scrim-foreground/[0.28]')}
        >
          {playing ? <Pause className="size-4 fill-current" aria-hidden="true" /> : <Play className="ml-0.5 size-4 fill-current" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => onStep?.(1, session)}
          aria-label={t('common.sonraki_parca')}
          className={cn(ROUND, 'hover:bg-scrim-foreground/[0.16]')}
        >
          <SkipForward className="size-[18px] fill-current" aria-hidden="true" />
        </button>
      </div>
      <div className="media-peek-drawer">
        <div>
          <Scrubber
            size="lg"
            tone="glass"
            showTimes
            timesLayout="inline"
            label={t('taskbar.title_parca_konumu', { title })}
            percent={clock.percent}
            positionMs={clock.positionMs}
            durationMs={clock.durationMs}
            live={playing && !(clock.durationMs > 0)}
            onCommit={(percent) => onSeek?.(session.id, percent)}
            className="gap-2 px-0.5 pt-1 text-[10.5px]"
          />
        </div>
      </div>
    </motion.div>
  );
}

export default SessionPeek;
