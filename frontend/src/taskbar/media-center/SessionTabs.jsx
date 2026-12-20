// Which stream the tray panel's media page is showing, as tabs on the cover. A session is one app, so its icon names it: the
// chosen tab is open with the app's name (a click opens the app), the others are round icons (a click shows that stream,
// resting on one gives its controls — SessionPeek).
import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, Music2 } from 'lucide-react';
import AppIcon from '../../ui/AppIcon.jsx';
import { Equalizer } from '../../ui/media/Equalizer.jsx';
import { useSessionClock } from '../../ui/media/useSessionClock.js';
import { rovingKeys } from '../../ui/rovingKeys.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { SessionPeek, usePeek } from './SessionPeek.jsx';

/** Sessions in the order they were first seen. The list itself puts the primary first, which would move a tab from under the pointer. */
export function useStableOrder(sessions) {
  const order = useRef([]);
  const ids = sessions.map((s) => s.id);
  order.current = [...order.current.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.current.includes(id))];
  return order.current.map((id) => sessions.find((s) => s.id === id));
}

// Liquid glass (index.css `.liquid-glass`), the same as the back button and the chips on the cover. The blur is the same at rest and
// under the pointer; hover swells it a little and brightens the sheen. Keyboard focus is an outline (a ring would replace its edges).
const TAB = 'liquid-glass relative flex h-8 shrink-0 cursor-pointer items-center rounded-full text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * How far into its track a stream is, as a ring round the small icon inside the round tab (the icon says the app, the ring says where
 * it is). Drawn to be read at a glance: a 3 px arc in the panel's accent colour over a clearly visible track, starting at 12 o'clock and
 * running clockwise, with a dot at its head so the end is never a guess. The icon is a little smaller than the tab so the ring has room.
 * Nothing for a stream whose length is unknown (a live one): there is nothing to measure. The page's own stream has its position bar.
 */
export const TAB_ICON_PX = 18;
export function TabRing({ session }) {
  const { percent, durationMs } = useSessionClock(session);
  if (!(durationMs > 0)) return null;
  const R = 13.25;
  const C = 2 * Math.PI * R;
  const shown = Math.min(100, Math.max(0, percent));
  return (
    <svg viewBox="0 0 32 32" className="pointer-events-none absolute inset-0 size-8 -rotate-90" aria-hidden="true" data-testid="media-tab-ring">
      <circle cx="16" cy="16" r={R} fill="none" strokeWidth="3" className="stroke-foreground/25" />
      <circle
        cx="16"
        cy="16"
        r={R}
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        className="stroke-[var(--media-ink)] transition-[stroke-dashoffset] duration-[250ms] ease-linear"
        strokeDasharray={C}
        strokeDashoffset={C * (1 - shown / 100)}
      />
      {/* the head: a dot on the arc's end (the group turns about the centre, the dot sits at 3 o'clock of the unturned ring) */}
      <g style={{ transform: `rotate(${shown * 3.6}deg)`, transformOrigin: '16px 16px', transition: 'transform 250ms linear' }} data-testid="media-tab-ring-head">
        <circle cx={16 + R} cy="16" r="2.4" className="fill-[var(--media-ink)] stroke-background" strokeWidth="1" />
      </g>
    </svg>
  );
}

function Icon({ session, size }) {
  return session.package
    ? <AppIcon pkg={session.package} size={size} className="shrink-0 rounded-full" />
    : <Music2 className="size-4 shrink-0" aria-hidden="true" />;
}

export function SessionTabs({ sessions, activeId, onSelect, onOpenApp, onToggle, onStep, onSeek }) {
  const ordered = useStableOrder(sessions);
  const list = useRef(null);
  const peek = usePeek();
  const peeked = sessions.find((s) => s.id === peek.id && s.id !== activeId) || null;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && peeked) {
      event.preventDefault();
      event.stopPropagation();
      peek.close();
      return;
    }
    rovingKeys(event, '[role="tab"]', { orientation: 'horizontal' });
  };
  const onEnter = (session, chosen) => (event) => {
    if (event.pointerType === 'touch') return;
    if (chosen) peek.close();
    else peek.open(session.id);
  };

  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label={t('taskbar.diger_aktif_akislar')}
        onKeyDown={onKeyDown}
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}
        className="no-scrollbar -m-1 -mt-1.5 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain p-1"
        data-testid="media-session-tabs"
      >
        {ordered.map((session) => {
          const chosen = session.id === activeId;
          const title = session.title || t('taskbar.medya');
          return (
            <button
              key={session.id}
              type="button"
              role="tab"
              aria-selected={chosen}
              tabIndex={chosen ? 0 : -1}
              onClick={() => {
                peek.close();
                if (!chosen) onSelect?.(session.id);
                else if (session.package) onOpenApp?.(session.package);
              }}
              onPointerEnter={onEnter(session, chosen)}
              onPointerLeave={peek.leave}
              onFocus={(event) => { if (!chosen && event.currentTarget.matches(':focus-visible')) peek.open(session.id); }}
              onBlur={peek.leave}
              aria-label={chosen ? t('taskbar.source_uygulamasini_ac', { source: session.source }) : `${session.source}: ${title}`}
              // Another tab has no tooltip: its card says the name, and the two would sit on top of each other.
              data-tooltip={chosen ? t('taskbar.source_uygulamasina_git', { source: session.source }) : undefined}
              data-tooltip-position="bottom"
              className={cn(
                TAB,
                chosen
                  ? 'group/app max-w-[156px] gap-1.5 pl-1 pr-2.5 text-[11.5px] font-semibold shadow-[0_2px_12px_rgba(0,0,0,0.16)]'
                  : 'w-8 justify-center active:scale-90',
                // whose mini player is open: the tab stands out a little (an outline would read as a second ring)
                session.id === peeked?.id && 'scale-110',
              )}
            >
              {!chosen && <TabRing session={session} />}
              <Icon session={session} size={chosen ? 24 : TAB_ICON_PX} />
              {chosen ? (
                <>
                  <span className="truncate">{session.source}</span>
                  {session.package && <ArrowUpRight className="size-3 shrink-0 opacity-60 transition-transform duration-150 group-hover/app:-translate-y-px group-hover/app:translate-x-px" aria-hidden="true" />}
                </>
              ) : session.is_playing && (
                <span className="absolute -bottom-0.5 -right-0.5 grid size-[15px] place-items-center rounded-full bg-scrim ring-1 ring-scrim-foreground/25" data-testid="media-tab-playing" aria-hidden="true">
                  <Equalizer tone="light" bars={3} playing className="h-[7px] gap-px [&>span]:w-[2px]" />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {peeked && <SessionPeek key={peeked.id} session={peeked} peek={peek} onSelect={onSelect} onToggle={onToggle} onStep={onStep} onSeek={onSeek} />}
    </>
  );
}

export default SessionTabs;
