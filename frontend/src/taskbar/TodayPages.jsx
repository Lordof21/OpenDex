// The notification panel's two tiles about today and the pages they grow into (ui/Morph.jsx): the date → this month and the next,
// the focus timer → a large ring with its length. The first day of the week and the names come from the language (calendarModel.js).
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Minus, Play, Plus, Square } from 'lucide-react';
import { cn } from '../lib/utils.js';
import SubBar from '../flyout/SubBar.jsx';
import { Chip } from '../flyout/parts.jsx';
import { PRESS, TILE } from '../ui/Bento.jsx';
import { activeLocale, t } from '../i18n/index.js';
import { focusProgress, monthCells, weekStartIndex, weekdayNames } from './calendarModel.js';

const INK = { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 };
const ROUND = 'grid size-8 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-[background-color,transform] duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:scale-90';
const LENGTHS = [15, 25, 35, 50];

/** What is left of the session as a ring that empties; it moves in step with the clock's seconds. */
function Ring({ progress, size, width, children, className, ...rest }) {
  const r = (size - width) / 2;
  const around = 2 * Math.PI * r;
  return (
    <span {...rest} className={cn('relative grid shrink-0 place-items-center', className)} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={width} className="stroke-muted" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={width} strokeLinecap="round" className="stroke-primary"
          style={{ strokeDasharray: around, strokeDashoffset: around * (1 - progress), transition: 'stroke-dashoffset 1s linear' }}
        />
      </svg>
      {children}
    </span>
  );
}

export function TodayTiles({ now, focus, onOpen }) {
  const locale = activeLocale();
  const date = now ?? new Date();
  const say = (options) => new Intl.DateTimeFormat(locale, options).format(date);
  return (
    <div className="grid h-[68px] shrink-0 grid-cols-2 gap-2">
      <button type="button" data-morph="calendar" aria-label={t('taskbar.takvimi_genislet')} aria-expanded={false} onClick={() => onOpen('calendar')} className={cn(TILE, PRESS, 'group flex min-w-0 items-center gap-3 px-3.5 text-left hover:bg-accent/50')}>
        <span data-fly="day" className="text-[32px] font-semibold leading-none tracking-[-0.04em] tabular-nums">{date.getDate()}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold capitalize leading-[17px]">{say({ weekday: 'long' })}</span>
          <span className="block truncate text-[11px] capitalize leading-[14px] text-muted-foreground">{say({ month: 'long', year: 'numeric' })}</span>
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5" />
      </button>
      <div data-morph="focus" className={cn(TILE, 'flex min-w-0 items-center pr-3')}>
        <button type="button" aria-label={`${t('taskbar.odak')} · ${focus.active ? focus.clock : `${focus.minutes} ${t('taskbar.dk')}`}`} onClick={() => onOpen('focus')} className="flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-center rounded-[inherit] pl-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="w-fit text-[17px] font-semibold leading-5 tracking-[-0.02em] tabular-nums">{focus.active ? focus.clock : `${focus.minutes} ${t('taskbar.dk')}`}</span>
          <span className="block w-full truncate text-[11px] leading-[14px] text-muted-foreground">{focus.active ? t('taskbar.bildirimler_sessizde') : t('taskbar.odak')}</span>
        </button>
        <button type="button" aria-pressed={focus.active} aria-label={focus.active ? t('taskbar.durdur') : t('taskbar.odaklanma')} onClick={focus.onToggle} className={cn(PRESS, 'shrink-0 rounded-full')}>
          <Ring data-fly="ring" size={42} width={3} progress={focus.active ? focusProgress(focus.clock, focus.minutes) : 1}>
            <span className="relative grid size-8 place-items-center rounded-full bg-primary text-primary-foreground">
              {focus.active ? <Square className="size-3" fill="currentColor" /> : <Play className="size-3.5 translate-x-px" fill="currentColor" />}
            </span>
          </Ring>
        </button>
      </div>
    </div>
  );
}

function Month({ year, month, today, locale, start }) {
  const total = new Date(year, month + 1, 0).getDate();
  const here = today.getMonth() === month && today.getFullYear() === year;
  return (
    <section aria-label={new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1))}>
      <div className="grid grid-cols-7 text-center text-[13px]">
        {monthCells(year, month, start).map((day, index) => {
          const inside = day >= 1 && day <= total;
          const isToday = inside && here && day === today.getDate();
          return (
            <span key={index} aria-current={isToday ? 'date' : undefined} className={cn('mx-auto grid size-9 select-none place-items-center rounded-full tabular-nums transition-colors', isToday ? 'bg-primary font-bold text-primary-foreground' : inside ? 'hover:bg-muted' : 'text-foreground/25')}>
              {inside ? day : new Date(year, month, day).getDate()}
            </span>
          );
        })}
      </div>
    </section>
  );
}

export function CalendarPage({ now, onBack }) {
  const locale = activeLocale();
  const today = now ?? new Date();
  const start = useMemo(() => weekStartIndex(locale), [locale]);
  const [cursor, setCursor] = useState(() => ({ year: today.getFullYear(), month: today.getMonth() }));
  const [yearView, setYearView] = useState(false);
  const wheelLock = useRef(0);
  const shift = useCallback((months) => setCursor((at) => {
    const next = new Date(at.year, at.month + months, 1);
    return { year: next.getFullYear(), month: next.getMonth() };
  }), []);
  const onWheel = (event) => {
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    const stamp = Date.now();
    if (Math.abs(delta) < 2 || stamp - wheelLock.current < 140) return;
    wheelLock.current = stamp;
    shift((delta > 0 ? 1 : -1) * (event.shiftKey || yearView ? 12 : 1));
  };
  const named = (at) => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(at.year, at.month, 1));
  const after = new Date(cursor.year, cursor.month + 1, 1);
  const next = { year: after.getFullYear(), month: after.getMonth() };
  const atToday = cursor.month === today.getMonth() && cursor.year === today.getFullYear();
  const step = yearView ? 12 : 1;

  return (
    <div className="flex h-full flex-col px-3 pb-3" aria-label={t('taskbar.takvim')} role="group">
      <div className="-mx-3 shrink-0">
        <SubBar
          title={t('taskbar.takvim')}
          onBack={onBack}
          action={!atToday && (
            <button type="button" onClick={() => { setCursor({ year: today.getFullYear(), month: today.getMonth() }); setYearView(false); }} className="h-8 cursor-pointer rounded-full bg-muted px-3.5 text-[12px] font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              {t('taskbar.bugun')}
            </button>
          )}
        />
      </div>
      <div className="flex shrink-0 items-end gap-3 px-2 pb-3 pt-1">
        <span data-fly="day" className="text-[56px] font-semibold leading-none tracking-[-0.05em] tabular-nums">{today.getDate()}</span>
        <span data-morph-fade className="pb-1">
          <span className="block text-[16px] font-semibold capitalize leading-5">{new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(today)}</span>
          <span className="block text-[12px] capitalize leading-4 text-muted-foreground">{named({ year: today.getFullYear(), month: today.getMonth() })}</span>
        </span>
      </div>
      <div data-morph-fade onWheel={onWheel} className={cn(TILE, 'dex-scroll min-h-0 flex-1 overflow-y-auto p-3')}>
        <div className="mb-1 flex items-center justify-between">
          <button type="button" aria-expanded={yearView} aria-label={t('taskbar.yil_ve_ay_secimi')} onClick={() => setYearView((v) => !v)} className="h-8 cursor-pointer rounded-full px-2.5 text-[14px] font-semibold capitalize outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            {yearView ? cursor.year : named(cursor)}
          </button>
          <span className="flex">
            <button type="button" className={ROUND} onClick={() => shift(-step)} aria-label={yearView ? t('taskbar.onceki_yil') : t('taskbar.onceki_ay')}><ChevronLeft className="size-4" /></button>
            <button type="button" className={ROUND} onClick={() => shift(step)} aria-label={yearView ? t('taskbar.sonraki_yil') : t('taskbar.sonraki_ay')}><ChevronRight className="size-4" /></button>
          </span>
        </div>
        {yearView ? (
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, index) => (
              <button key={index} type="button" onClick={() => { setCursor((at) => ({ ...at, month: index })); setYearView(false); }} className={cn('relative h-12 cursor-pointer rounded-2xl text-[13px] font-semibold capitalize outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring', index === cursor.month ? 'z-10 text-primary-foreground' : 'hover:bg-muted')}>
                {index === cursor.month && <motion.span layoutId="calendar-month" aria-hidden="true" className="absolute inset-0 bg-primary" style={{ borderRadius: 16 }} transition={INK} />}
                <span className="relative">{new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(cursor.year, index, 1))}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted-foreground">
              {weekdayNames(locale, start, 'short').map((day, i) => <span key={i} className="grid h-7 place-items-center">{day}</span>)}
            </div>
            <Month {...cursor} today={today} locale={locale} start={start} />
            <p className="mt-3 px-2.5 pb-1 text-[14px] font-semibold capitalize">{named(next)}</p>
            <Month {...next} today={today} locale={locale} start={start} />
          </>
        )}
      </div>
    </div>
  );
}

export function FocusPage({ focus, onBack }) {
  const { minutes, onMinutes, active, clock, onToggle } = focus;
  return (
    <div className="flex h-full flex-col px-3 pb-3">
      <div className="-mx-3 shrink-0"><SubBar title={t('taskbar.odak')} onBack={onBack} /></div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-7 pb-10">
        {/* The small ring of the tile grows into this one, the time inside it. */}
        <span data-fly="ring" className="block">
          <Ring size={232} width={10} progress={active ? focusProgress(clock, minutes) : 1}>
            <span data-morph-fade className="relative flex flex-col items-center gap-1.5">
              <span className="text-[44px] font-semibold leading-none tracking-[-0.04em] tabular-nums">{active ? clock : `${minutes} ${t('taskbar.dk')}`}</span>
              <span className="text-[12px] text-muted-foreground">{active ? t('taskbar.bildirimler_sessizde') : t('taskbar.odaklanma')}</span>
            </span>
          </Ring>
        </span>
        <div data-morph-fade className={cn('flex items-center gap-1.5 transition-opacity duration-200', active && 'pointer-events-none opacity-30')} inert={active ? '' : undefined}>
          <button type="button" className={cn(ROUND, 'bg-muted')} onClick={() => onMinutes?.(Math.max(5, minutes - 5))} aria-label={t('taskbar.odak_suresini_azalt')}><Minus className="size-4" /></button>
          {LENGTHS.map((length) => <Chip key={length} chosen={length === minutes} onClick={() => onMinutes?.(length)}>{length} {t('taskbar.dk')}</Chip>)}
          <button type="button" className={cn(ROUND, 'bg-muted')} onClick={() => onMinutes?.(Math.min(120, minutes + 5))} aria-label={t('taskbar.odak_suresini_artir')}><Plus className="size-4" /></button>
        </div>
        <button data-morph-fade type="button" aria-pressed={active} onClick={onToggle} className={cn(PRESS, 'flex h-12 items-center gap-2 rounded-full px-8 text-[14px] font-semibold', active ? 'bg-muted text-foreground' : 'bg-primary text-primary-foreground')}>
          {active ? <Square className="size-3.5" fill="currentColor" /> : <Play className="size-3.5" fill="currentColor" />}
          {active ? t('taskbar.durdur') : t('taskbar.odaklanma')}
        </button>
      </div>
    </div>
  );
}
