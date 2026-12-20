// The mini player of a stream that is NOT on the page, under its tab: the SAME row as in the taskbar's "Diğer akışlar" (ui/media/StreamRow.jsx:
// cover, name, the position bar on hover, play with its ring that opens into previous · play · next), on a dark frosted pill. Opens on hover
// (after a short rest, so crossing the tabs opens nothing) or keyboard focus. Dark frosted glass in both themes: what is behind it is a cover,
// which can be white or black, and it must not be mistaken for the page's own player.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { StreamRow } from '../../ui/media/StreamRow.jsx';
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

export function SessionPeek({ session, peek, onSelect, onToggle, onStep, onSeek }) {
  const reduce = useReducedMotion();
  const title = session.title || t('taskbar.medya');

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
      // Beside the tab list, not in it (the list scrolls and would clip it); spans the cover, under the tabs and the back button. The card IS the
      // row's pill: the blur is its only difference from the same row in the taskbar's "Diğer akışlar". When the play button opens into
      // previous · play · next the card grows to the right with it (index.css .media-peek), like the row's ground in the taskbar.
      className="media-peek absolute -left-11 right-0 top-full mt-2 origin-top rounded-full bg-scrim/55 text-scrim-foreground shadow-[0_10px_30px_-8px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-scrim-foreground/[0.14] liquid-glass-panel"
      data-testid="media-session-peek"
    >
      <StreamRow
        session={session}
        tone="glass"
        onSelect={(id) => { peek.close(); onSelect?.(id); }}
        onToggle={onToggle}
        onStep={onStep}
        onSeek={onSeek}
      />
    </motion.div>
  );
}

export default SessionPeek;
