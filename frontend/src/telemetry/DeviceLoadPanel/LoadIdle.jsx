// Telefon Yükü while measuring is OFF: nothing is asked of the phone, and the panel shows what this computer knows anyway. A home like the
// other panels': the two temperatures, what OpenDeX sends to the phone, what happened, and the one button that starts measuring, which
// stays in its place while a list slides open or shut above it. The temperatures have no timer: they are read when the panel opens and when Android's
// thermal status changes (the battery's comes by itself, the phone pushes it). Commands and events are counted on this computer; the lists
// look at the backend every 4 s while the panel is open.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ChevronDown, Flame, Play } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useDeviceLoadStore } from '../deviceLoadStore.js';
import { MARKER_KINDS, SEVERITY, THERMAL_LEVELS, fmt, fmtTime } from '../loadModel.js';
import { PRESS, TILE } from '../../ui/Bento.jsx';
import { t } from '../../i18n/index.js';
import { SmoothHeight } from '../motionParts.jsx';
import { agoText } from './panelParts.jsx';

const LIST_EVERY_MS = 4_000; // commands and events are counted on this computer: asking for them costs the phone nothing
const SHOWN = 3;
const OLD_AFTER_S = 120; // a pushed reading older than this says how old it is
const STATE_SEVERITY = { ok: 'good', warm: 'warning', hot: 'critical' }; // the backend's battery_state / soc_state

/** One temperature: the number is large, a dot says whether it is comfortable. No number is invented: unread = "—". */
function TempTile({ label, value, state, ageS }) {
  const severity = STATE_SEVERITY[state] || null;
  const known = Number.isFinite(value);
  return (
    <div className={cn(TILE, 'flex min-w-0 flex-col justify-between p-3.5')}>
      <span className="flex items-center gap-1.5 text-[12px] font-semibold">
        <span className="size-2 shrink-0 rounded-full" style={{ background: severity ? SEVERITY[severity].color : 'var(--muted-foreground)', opacity: severity ? 1 : 0.4 }} aria-hidden="true" />
        {label}
      </span>
      <span>
        <span className="block text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
          {known ? fmt(value, 1) : '—'}
          {known && <span className="ml-1 text-[14px] font-medium tracking-normal text-muted-foreground">°C</span>}
          {severity && <span className="sr-only"> ({SEVERITY[severity].label})</span>}
        </span>
        {known && ageS > OLD_AFTER_S && <span className="mt-1 block text-[11px] leading-[14px] text-muted-foreground">{t('telemetry.deger_yasi', { ago: agoText(ageS) })}</span>}
      </span>
    </div>
  );
}

/** Who keeps the phone busy, at a glance: each kind's share of the last minute. Ink, lighter for each next one; a heavy kind warns. */
function RateBar({ rows }) {
  const total = rows.reduce((acc, r) => acc + r.per_min, 0);
  if (!total) return null;
  return (
    <div className="flex h-2 shrink-0 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={t('telemetry.komut_hizlari')}>
      {rows.slice(0, 4).map((r, i) => (
        <span
          key={r.key}
          title={`${r.label}: ${fmt(r.per_min, 0)}`}
          className="block h-full min-w-[4px] rounded-full transition-[width] duration-500 ease-out"
          style={{ width: `${(r.per_min / total) * 100}%`, background: r.heavy ? 'var(--viz-warning)' : 'var(--primary)', opacity: Math.max(0.25, 1 - i * 0.3) }}
        />
      ))}
    </div>
  );
}

function CommandRow({ command: c }) {
  return (
    <li className="flex h-7 items-center gap-2 text-[12px]">
      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={c.command}>{c.command}</code>
      <span className="shrink-0 text-[11px] text-muted-foreground" title={c.via === 'daemon' ? t('telemetry.telefondaki_yardimci_calistirdi_adb') : t('telemetry.adb_ile_gonderildi')}>
        {c.via === 'daemon' ? t('telemetry.yardimci') : c.via === 'adb' ? 'adb' : '—'}
      </span>
      <span className="w-7 shrink-0 text-right font-semibold tabular-nums">{fmt(c.per_min, 0)}</span>
    </li>
  );
}

function EventRow({ event: m }) {
  return (
    <li className="flex h-7 items-center gap-2 text-[12px]" title={[m.label, m.package, m.detail].filter(Boolean).join(' · ')}>
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold" aria-hidden="true">{MARKER_KINDS[m.kind]?.glyph || '•'}</span>
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{m.label}</span>
        <span className="text-muted-foreground">{[m.package, m.detail].filter(Boolean).map((part) => ` · ${part}`).join('')}</span>
      </span>
      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{fmtTime(m.t)}</span>
    </li>
  );
}

/** A list's tile: its newest or busiest three, and the rest in place: opening, the box slides open over the added rows; closing, it slides
 *  shut over them first and then they go. `render(item)` draws a row. */
function ListTile({ title, figure, unit, items, render, label, ordered = false, empty, children }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const List = ordered ? 'ol' : 'ul';
  const toggle = () => {
    if (!open) setOpen(true);
    else if (box.current) box.current.collapseTo(`${List} > li`, SHOWN, () => setOpen(false));
    else setOpen(false);
  };
  return (
    <section aria-label={title} className={cn(TILE, 'shrink-0 p-3')}>
      <header className="mb-1.5 flex h-6 items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{title}</h3>
        {figure != null && <span className="shrink-0 text-[11px] text-muted-foreground"><b className="text-[15px] font-semibold tabular-nums text-foreground">{figure}</b> {unit}</span>}
        {items.length > SHOWN && (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-label={open ? t('telemetry.daralt') : t('telemetry.tumunu_goster', { count: items.length })}
            data-tooltip={open ? t('telemetry.daralt') : t('telemetry.tumunu_goster', { count: items.length })}
            className={cn(PRESS, 'flex h-7 shrink-0 items-center gap-0.5 rounded-full bg-muted pl-2.5 pr-1.5 text-[11.5px] font-semibold tabular-nums hover:bg-accent')}
          >
            {items.length}<ChevronDown className={cn('size-3.5 transition-transform duration-300', open && 'rotate-180')} />
          </button>
        )}
      </header>
      {children}
      {items.length ? (
        <SmoothHeight ref={box} changeKey={open}>
          <List aria-label={label}>{(open ? items : items.slice(0, SHOWN)).map(render)}</List>
        </SmoothHeight>
      ) : <p className="text-[12px] text-muted-foreground">{empty}</p>}
    </section>
  );
}

/** What keeps this view current. */
function useIdleFeeds(bound) {
  useEffect(() => {
    const load = () => useDeviceLoadStore.getState().load();
    const id = setInterval(load, LIST_EVERY_MS);
    return () => clearInterval(id);
  }, []);
  const thermalLevel = useSystemStore((s) => s.thermalLevel);
  useEffect(() => {
    if (bound) useSystemStore.getState().fetchBatteryHealth();
  }, [bound, thermalLevel]);
}

/** The body of the panel. The shell (size, motion) belongs to DeviceLoadPanel. */
export default function LoadIdle({ markers, adb, adbTop, bound, busy, onToggle }) {
  useIdleFeeds(bound);
  const events = useMemo(() => [...markers].reverse(), [markers]);
  const total = adb.reduce((acc, r) => acc + r.per_min, 0);
  const report = useSystemStore((s) => s.batteryHealth);
  const pushed = useSystemStore((s) => s.batteryInfo?.temperature_c); // the battery's own 5-second push: always fresh, free
  const thermal = bound ? report?.thermal : null;
  const batteryC = bound && Number.isFinite(pushed) && pushed > 0 ? pushed : thermal?.battery_c;
  const level = THERMAL_LEVELS[thermal?.android_level] || null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <header className="flex h-8 shrink-0 items-center gap-2 pl-1">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{t('telemetry.telefon_yuku_2')}</h2>
        <span className="shrink-0 pr-1 text-[11.5px] text-muted-foreground">{t('telemetry.olcum_kapali_durum')}</span>
      </header>
      {/* Its own corners are the cards': one that is cut off below still ends round. */}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-[18px]">
      <div className="grid h-[104px] shrink-0 grid-cols-2 gap-2">
        <TempTile label={t('common.pil_2')} value={batteryC} state={thermal?.battery_state} />
        <TempTile label={t('telemetry.islemci')} value={thermal?.soc_c} state={thermal?.soc_state} ageS={thermal?.soc_age_s} />
      </div>
      <p className={cn(TILE, 'flex h-9 shrink-0 items-center gap-2 px-3.5 text-[12px] font-medium')} aria-live="polite">
        <Flame className="size-4 shrink-0" style={{ color: level ? SEVERITY[level.severity]?.color : undefined }} strokeWidth={1.9} aria-hidden="true" />
        <span className="truncate">{!bound ? t('telemetry.telefon_bagli_degil') : level ? t('telemetry.android_termal', { value: level.label }) : t('telemetry.sicaklik_yok')}</span>
      </p>
      <ListTile
        title={t('telemetry.neler_oluyor')}
        figure={total > 0 ? fmt(total, 0) : null}
        unit={t('panel.per_minute')}
        items={adbTop}
        label={t('telemetry.en_sik_komutlar')}
        empty={t('telemetry.son_1_dakikada_komut_yok')}
        render={(c) => <CommandRow key={`${c.via}|${c.command}`} command={c} />}
      >
        <div className="mb-1.5"><RateBar rows={adb} /></div>
      </ListTile>
      <ListTile
        ordered
        title={t('telemetry.olaylar')}
        items={events}
        label={t('telemetry.olaylar')}
        empty={t('telemetry.henuz_olay_yok')}
        render={(m) => <EventRow key={m.id} event={m} />}
      />
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={false}
        aria-label={t('telemetry.olcumu_ac')}
        disabled={busy}
        onClick={() => onToggle(true)}
        className={cn(PRESS, 'flex h-12 shrink-0 items-center gap-3 rounded-[18px] bg-primary px-4 text-left text-primary-foreground disabled:cursor-default disabled:opacity-60')}
      >
        {busy ? <Activity className="size-5 shrink-0 animate-pulse" /> : <Play className="size-[18px] shrink-0" fill="currentColor" />}
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-4">{t('panel.start_reading')}</span>
          <span className="block truncate text-[11px] leading-[14px] text-primary-foreground/70">{t('panel.start_reading_hint')}</span>
        </span>
      </button>
    </div>
  );
}
