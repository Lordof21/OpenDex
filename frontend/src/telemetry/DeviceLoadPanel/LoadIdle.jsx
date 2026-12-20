// Telefon Yükü, "ölçüm kapalı" hali: telefona hiçbir şey sorulmaz; panel küçülür ve yalnız PC'nin zaten bildiklerini gösterir —
// OpenDeX'in telefona gönderdiği komutlar ve olaylar TEK kartta (önce "şu an ne kadar", sonra "ne oldu") — ve panel açıkken
// telefonun sıcaklığını (pil: telefonun kendi 5 sn'lik itişi; işlemci: telefonun son bildirdiği değer, yaşıyla). Sıcaklık için
// zamanlayıcı yok: kart açılınca ve Android'in termal durumu değişince okunur. Komut sayaçları ve olay günlüğü zaten bu bilgisayarda
// tutuluyor; liste yalnız kart açıkken 4 sn'de bir bu bilgisayardaki arka uca bakar.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Flame, Radio, Thermometer } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { useSystemStore } from '../../state/systemStore.js';
import { useDeviceLoadStore } from '../deviceLoadStore.js';
import { SmoothHeight } from '../motionParts.jsx';
import { MARKER_KINDS, SEVERITY, THERMAL_LEVELS, fmt, fmtTime } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { Aside, MoreToggle, Section, agoText } from './panelParts.jsx';
import LoadMonitorSwitch from './LoadMonitorSwitch.jsx';

const LIST_EVERY_MS = 4_000; // commands and events are counted on this computer: asking for them costs the phone nothing
const COMMANDS_SHOWN = 3;
const EVENTS_SHOWN = 4;
const OLD_AFTER_S = 120; // a pushed reading older than this says how old it is
const STATE_SEVERITY = { ok: 'good', warm: 'warning', hot: 'critical' }; // the backend's battery_state / soc_state

/** Opening: the list grows (SmoothHeight). Closing: the box slides shut over the extra rows first, then they go. */
function toggleList(open, setOpen, box, selector, keep) {
  if (!open) setOpen(true);
  else if (box.current) box.current.collapseTo(selector, keep, () => setOpen(false));
  else setOpen(false);
}

/** "Daemon RPC (telefondaki yardımcı)" → "Daemon RPC": the legend wants the short name. */
const shortLabel = (label) => String(label || '').replace(/\s*\(.*\)\s*$/, '');

/** One temperature: the number is large, a dot says whether it is comfortable. No number is invented — unread = "—". */
function TempTile({ label, value, state, ageS }) {
  const severity = STATE_SEVERITY[state] || null;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-xl bg-background/70 px-3 py-2.5 ring-1 ring-border/50">
      <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-muted-foreground">
        <span
          className="size-1.5 shrink-0 rounded-full"
          style={{ background: severity ? SEVERITY[severity].color : 'var(--muted-foreground)', opacity: severity ? 1 : 0.4 }}
          aria-hidden="true"
        />
        {label}
      </span>
      <span className="text-[22px] font-semibold leading-none tracking-[-0.02em] text-foreground tabular-nums">
        {Number.isFinite(value) ? fmt(value, 1) : '—'}
        {Number.isFinite(value) && <span className="ml-0.5 text-[12px] font-medium text-muted-foreground">°C</span>}
        {severity && <span className="sr-only"> ({SEVERITY[severity].label})</span>}
      </span>
      {Number.isFinite(value) && ageS > OLD_AFTER_S && (
        <span className="text-[10px] leading-3 text-muted-foreground">{t('telemetry.deger_yasi', { ago: agoText(ageS) })}</span>
      )}
    </div>
  );
}

function Temperatures({ bound }) {
  const report = useSystemStore((s) => s.batteryHealth);
  const pushed = useSystemStore((s) => s.batteryInfo?.temperature_c); // the battery's own 5-second push: always fresh, free
  const thermal = bound ? report?.thermal : null;
  const batteryC = bound && Number.isFinite(pushed) && pushed > 0 ? pushed : thermal?.battery_c;
  const level = THERMAL_LEVELS[thermal?.android_level] || null;
  return (
    <Section title={t('telemetry.sicaklik_ani')} icon={Thermometer} aside={<Aside>{bound ? t('telemetry.sicaklik_aralik') : t('telemetry.telefon_bagli_degil')}</Aside>}>
      <div className="flex gap-2">
        <TempTile label={t('common.pil_2')} value={batteryC} state={thermal?.battery_state} />
        <TempTile label={t('telemetry.islemci')} value={thermal?.soc_c} state={thermal?.soc_state} ageS={thermal?.soc_age_s} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-muted-foreground" aria-live="polite">
        <Flame className="size-3 shrink-0" style={{ color: level ? SEVERITY[level.severity]?.color : undefined }} strokeWidth={2.2} aria-hidden="true" />
        {level ? (
          <>
            <span className="font-semibold text-foreground">{t('telemetry.android_termal', { value: level.label })}</span>
          </>
        ) : (
          t('telemetry.sicaklik_yok')
        )}
      </p>
    </Section>
  );
}

/** The commands' share of the last minute as one bar: who keeps the phone busy, at a glance. */
function RateBar({ rows }) {
  const total = rows.reduce((acc, r) => acc + r.per_min, 0);
  if (!total) return null;
  const shown = rows.slice(0, 4);
  return (
    <div className="mb-2.5">
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-muted" role="img" aria-label={t('telemetry.komut_hizlari')}>
        {shown.map((r, i) => (
          <span
            key={r.key}
            className="block h-full min-w-[3px] transition-[width] duration-500 ease-out first:rounded-l-full last:rounded-r-full"
            style={{
              width: `${(r.per_min / total) * 100}%`,
              background: r.heavy ? 'var(--viz-warning)' : 'var(--viz-opendex)',
              opacity: Math.max(0.35, 1 - i * 0.2),
            }}
          />
        ))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-muted-foreground">
        {shown.map((r, i) => (
          <li key={r.key} className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: r.heavy ? 'var(--viz-warning)' : 'var(--viz-opendex)', opacity: Math.max(0.35, 1 - i * 0.2) }} aria-hidden="true" />
            <span title={r.label}>{shortLabel(r.label)}</span>
            <span className="font-semibold tabular-nums text-foreground">{fmt(r.per_min, 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Commands({ adb, adbTop, open, setOpen, box }) {
  const shown = open ? adbTop : adbTop.slice(0, COMMANDS_SHOWN);
  return (
    <div>
      <RateBar rows={adb} />
      {adbTop.length === 0 ? (
        <p className="text-[10.5px] text-muted-foreground">{t('telemetry.son_1_dakikada_komut_yok')}</p>
      ) : (
        <>
          <p className="pb-1 text-[11.5px] font-semibold text-muted-foreground">{t('telemetry.en_sik_komutlar')}</p>
          <SmoothHeight ref={box} changeKey={open}>
            <ul className="space-y-1.5" aria-label={t('telemetry.en_sik_komutlar')}>
              {shown.map((c) => (
                <li key={`${c.via}|${c.command}`} className="grid min-h-5 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 text-[10.5px]">
                  <code className="truncate font-mono text-[10.5px] text-foreground" title={c.command}>{c.command}</code>
                  <span
                    className="rounded-full bg-background px-1.5 py-px text-[10px] font-semibold text-muted-foreground ring-1 ring-border/70"
                    title={c.via === 'daemon' ? t('telemetry.telefondaki_yardimci_calistirdi_adb') : t('telemetry.adb_ile_gonderildi')}
                  >
                    {c.via === 'daemon' ? t('telemetry.yardimci') : c.via === 'adb' ? 'adb' : '—'}
                  </span>
                  <span className="w-6 text-right font-semibold tabular-nums text-foreground">{fmt(c.per_min, 0)}</span>
                </li>
              ))}
            </ul>
          </SmoothHeight>
          <MoreToggle
            open={open}
            hiddenCount={adbTop.length - COMMANDS_SHOWN}
            onToggle={() => toggleList(open, setOpen, box, 'ul > li', COMMANDS_SHOWN)}
            moreLabel={t('telemetry.tumunu_goster', { count: adbTop.length })}
          />
        </>
      )}
    </div>
  );
}

/** The events as a timeline: a thin rail on the left, the newest on top. Not clickable: with no charts there is no moment to select. */
function Events({ events, open, setOpen, box }) {
  const shown = open ? events : events.slice(0, EVENTS_SHOWN);
  return (
    <div>
      <p className="pb-1.5 text-[11.5px] font-semibold text-muted-foreground">{t('telemetry.olaylar')}</p>
      {events.length === 0 ? (
        <p className="text-[10.5px] text-muted-foreground">{t('telemetry.henuz_olay_yok')}</p>
      ) : (
        <>
          <SmoothHeight ref={box} changeKey={open}>
            <ol className="relative space-y-1" aria-label={t('telemetry.olaylar')}>
              <span className="absolute bottom-2 left-[9.5px] top-2 w-px bg-border/70" aria-hidden="true" />
              {shown.map((m) => (
                <li key={m.id} className="relative flex items-center gap-2 text-[10.5px]">
                  <span className="relative z-[1] grid size-5 shrink-0 place-items-center rounded-full bg-card font-semibold text-foreground ring-1 ring-border/70" aria-hidden="true">
                    {MARKER_KINDS[m.kind]?.glyph || '•'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground" title={[m.label, m.package, m.detail].filter(Boolean).join(' · ')}>
                    {m.label}
                    {m.package && <span className="text-muted-foreground"> · {m.package}</span>}
                    {m.detail && <span className="text-muted-foreground"> · {m.detail}</span>}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{fmtTime(m.t)}</span>
                </li>
              ))}
            </ol>
          </SmoothHeight>
          <MoreToggle
            open={open}
            hiddenCount={events.length - EVENTS_SHOWN}
            onToggle={() => toggleList(open, setOpen, box, 'ol > li', EVENTS_SHOWN)}
            moreLabel={t('telemetry.daha_fazla_goster', { count: events.length - EVENTS_SHOWN })}
          />
        </>
      )}
    </div>
  );
}

/** What keeps this view current. The command and event lists come from this computer (a 4 s look at the backend, only while the card is
 *  open); the temperatures are NOT on a timer: they are read when the card opens and again when Android's thermal status changes. */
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

/** The header and the body of the small panel. The shell (size, motion) belongs to DeviceLoadPanel. */
export default function LoadIdle({ markers, adb, adbTop, bound, busy, onToggle }) {
  useIdleFeeds(bound);
  const events = useMemo(() => [...markers].reverse(), [markers]);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(false);
  const commandsBox = useRef(null);
  const eventsBox = useRef(null);
  const totalRate = adb.reduce((acc, r) => acc + r.per_min, 0);

  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Activity className="size-[18px]" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold leading-5 tracking-[-0.015em]">{t('telemetry.telefon_yuku_2')}</h2>
            <p className="flex items-center gap-1.5 truncate text-[11px] leading-4 text-muted-foreground">
              <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />
              <span className="truncate">{t('telemetry.olcum_kapali_durum')}</span>
            </p>
          </div>
        </div>
        <LoadMonitorSwitch on={false} busy={busy} onToggle={onToggle} />
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden dex-scroll p-3.5 [scrollbar-gutter:stable_both-edges]">
        <Temperatures bound={bound} />

        <Section
          title={t('telemetry.neler_oluyor')}
          icon={Radio}
          aside={totalRate > 0 ? <Aside>{t('telemetry.dakikada_komut', { total: fmt(totalRate, 0) })}</Aside> : undefined}
        >
          <Commands adb={adb} adbTop={adbTop} open={commandsOpen} setOpen={setCommandsOpen} box={commandsBox} />
          <div className={cn('mt-2.5 border-t border-border/60 pt-2.5')}>
            <Events events={events} open={eventsOpen} setOpen={setEventsOpen} box={eventsBox} />
          </div>
        </Section>

        <p className="px-0.5 pb-0.5 text-[10.5px] leading-[14px] text-muted-foreground">{t('telemetry.olcum_kapali_not')}</p>
      </div>
    </>
  );
}
