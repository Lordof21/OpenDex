import React from 'react';
import { Activity } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { SmoothHeight } from '../motionParts.jsx';
import { MARKER_KINDS, fmtTime } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { Aside, EVENTS_SHOWN, MoreToggle, Section } from './panelParts.jsx';

/** What happened in the range. Hover: that moment on every chart. Click: select it. */
export default function LoadEvents({
  sectionRef, flash, recentAll, focusOfEvents, eventsBox, eventsOpen, recentMarkers, pinMoment, setPickedId, setPinnedT, setHoverT,
  toggleList, setEventsOpen,
}) {
  return (
    <Section ref={sectionRef('events')} flash={flash === 'events'} title={t('telemetry.olaylar')} icon={Activity} aside={<Aside>{t('telemetry.olay_ipucu')}</Aside>}>
      {recentAll.length === 0 ? (
        <p className="text-[10.5px] text-muted-foreground">{t('telemetry.bu_aralikta_olay_yok')}</p>
      ) : (
        <>
          {focusOfEvents.active && focusOfEvents.packages.size > 0 && (
            <p className="pb-1 text-[10.5px] leading-[13px] text-muted-foreground" aria-live="polite">
              {t('telemetry.olay_odak_ozet', { app: [...focusOfEvents.packages].join(', '), count: focusOfEvents.relatedCount })}
            </p>
          )}
          <SmoothHeight ref={eventsBox} changeKey={eventsOpen}>
            <ol className="space-y-0.5" aria-label={t('telemetry.olaylar')}>
              {recentMarkers.map((m) => {
                const tone = focusOfEvents.tone(m);
                const selected = tone === 'selected';
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (selected) pinMoment(null);
                        else { setPickedId(m.id); setPinnedT(m.t); }
                      }}
                      onPointerEnter={() => setHoverT(m.t)}
                      onPointerLeave={() => setHoverT(null)}
                      onFocus={() => setHoverT(m.t)}
                      onBlur={() => setHoverT(null)}
                      aria-pressed={selected}
                      data-tone={tone}
                      title={t('telemetry.bu_ani_sec')}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2 rounded-xl px-1 py-0.5 text-left text-[10.5px] outline-none transition-[background-color,opacity,box-shadow] duration-150 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring',
                        // The clicked event is solid; the same app's other events are tinted with a bar on the left; other apps recede.
                        selected && 'bg-accent text-accent-foreground ring-1 ring-foreground/25',
                        tone === 'related' && 'bg-accent/40 shadow-[inset_2px_0_0_0_var(--foreground)]',
                        tone === 'dim' && 'opacity-40 hover:opacity-100',
                      )}
                    >
                      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full bg-background font-semibold text-foreground ring-1 ring-border/60', selected && 'ring-foreground/60')} aria-hidden="true">
                        {MARKER_KINDS[m.kind]?.glyph || '•'}
                      </span>
                      <span className={cn('min-w-0 flex-1 truncate text-foreground', selected && 'font-semibold')}>
                        {m.label}
                        {m.package && <span className={tone === 'related' || selected ? 'font-medium text-foreground' : 'text-muted-foreground'}> · {m.package}</span>}
                        {m.detail && <span className="text-muted-foreground"> · {m.detail}</span>}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{fmtTime(m.t)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </SmoothHeight>
          <MoreToggle
            open={eventsOpen}
            hiddenCount={recentAll.length - EVENTS_SHOWN}
            onToggle={() => toggleList(eventsOpen, setEventsOpen, eventsBox, 'ol > li', EVENTS_SHOWN)}
            moreLabel={t('telemetry.daha_fazla_goster', { count: recentAll.length - EVENTS_SHOWN })}
          />
        </>
      )}
    </Section>
  );
}
