// Telefon Yükü — "how hard is the phone working, and how much of it is OpenDeX?" in one panel.
// Reading order: the headline temperature + three stat tiles (CPU, power, the video stream — each takes you to its chart)
// → findings (why it is warm; each one takes you to its evidence) → temperature over time → CPU by owner over time → the
// encoder (pixels, bandwidth) → who/what in detail (processes, video streams, OpenDeX's own background commands) →
// events. A table view replaces every chart with its numbers (and copies them for a spreadsheet).
// Every chart shares one crosshair; a click selects a moment (summary bar on top, "Back to live"), and the process and
// stream tables then show that moment. A DRAG across any chart zooms every chart and table to that window (the headline
// numbers stay live; a chip gives the window back). Under the temperature and CPU charts: lowest / mean / peak of the
// range — the peak button selects that moment. Android's thermal limit is shaded on the temperature chart, and a
// tooltip names what else was going on (CPU, power, the busiest process). Hovering a legend entry or a process row
// brings its owner's band forward; process rows carry a trend line over the range.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Crosshair, Flame, X } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { Z_INDEX } from '../../ui/zIndex.js';
import { useDeviceLoadStore } from '../deviceLoadStore.js';
import { useSharedHover } from '../TimeChart.jsx';
import {
  GROUPS,
  SEVERITY,
  TEMP_CRITICAL_C,
  TEMP_SERIES,
  TEMP_WARN_C,
  THERMAL_LEVELS,
  bodyTemp,
  encodeLoad,
  fmt,
  fmtClock,
  fmtTime,
  gapSeconds,
  groupValue,
  inRange,
  isStale,
  mean,
  powerLabel,
  processTable,
  rangeStats,
  eventFocus,
  sampleAt,
  slopePerMin,
  sortProcesses,
  sourcesText,
  tempSeverity,
  thermalSpans,
} from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { EVENTS_SHOWN, FLASH_MS, Findings, PROCS_SHOWN, Section, useNowS } from './panelParts.jsx';
import LoadCharts from './LoadCharts.jsx';
import LoadDetails from './LoadDetails.jsx';
import LoadEvents from './LoadEvents.jsx';
import LoadHeadline from './LoadHeadline.jsx';
import LoadPanelHeader from './LoadPanelHeader.jsx';
import LoadIdle from './LoadIdle.jsx';
import { useHeightMorph } from '../useHeightMorph.js';

export { DeviceLoadTrayButton } from './DeviceLoadTrayButton.jsx';

export function DeviceLoadPanel(motionProps) {
  const samplesAll = useDeviceLoadStore((s) => s.samples);
  const markersAll = useDeviceLoadStore((s) => s.markers);
  const insights = useDeviceLoadStore((s) => s.insights);
  const adb = useDeviceLoadStore((s) => s.adb);
  const adbTop = useDeviceLoadStore((s) => s.adbTop);
  const intervalS = useDeviceLoadStore((s) => s.intervalS);
  const active = useDeviceLoadStore((s) => s.active);
  const loading = useDeviceLoadStore((s) => s.loading);
  const error = useDeviceLoadStore((s) => s.error);
  const lastError = useDeviceLoadStore((s) => s.lastError);
  const rangeMinutes = useDeviceLoadStore((s) => s.rangeMinutes);
  const setRange = useDeviceLoadStore((s) => s.setRange);
  const tableView = useDeviceLoadStore((s) => s.tableView);
  const setTableView = useDeviceLoadStore((s) => s.setTableView);
  const load = useDeviceLoadStore((s) => s.load);
  const enabled = useDeviceLoadStore((s) => s.enabled);
  const bound = useDeviceLoadStore((s) => s.bound || !s.loadedOnce); // until the first answer, do not claim there is no phone
  const switching = useDeviceLoadStore((s) => s.switching);
  const setMonitoring = useDeviceLoadStore((s) => s.setMonitoring);
  const shellRef = useRef(null);
  useHeightMorph(shellRef, enabled);
  const [hoverT, setHoverT] = useSharedHover();
  const [pinnedT, setPinnedT] = useState(null);
  const [pickedId, setPickedId] = useState(null); // the event clicked in the list: it, not every event at that moment, is "the selected one"
  const [zoom, setZoom] = useState(null); // [from, to] — a window the user dragged out on a chart; null = the live range
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(null);
  const [highlight, setHighlight] = useState(null); // an owner group whose band is brought forward
  const [hiddenGroups, setHiddenGroups] = useState(() => new Set());
  const [procSort, setProcSort] = useState('avg');
  const [procsOpen, setProcsOpen] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(false);
  const procsBox = useRef(null);
  const eventsBox = useRef(null);
  // Opening: the list grows and its box slides open (SmoothHeight). Closing: the box slides shut over the extra rows
  // first, and they are removed once it is closed (collapseTo) — symmetric, never an instant cut.
  const toggleList = (open, setOpen, box, selector, keep) => {
    if (!open) setOpen(true);
    else if (box.current) box.current.collapseTo(selector, keep, () => setOpen(false));
    else setOpen(false);
  };

  // A headline tile → its section: scroll it into view and ring it briefly. Only the panel's OWN scroll box moves:
  // `scrollIntoView` also scrolls every scrollable ancestor (the desktop root) and left a blank band under the page.
  const scrollerRef = useRef(null);
  const sectionEls = useRef({});
  const sectionRef = (key) => (el) => {
    sectionEls.current[key] = el;
  };
  const [flash, setFlash] = useState(null);
  const flashTimer = useRef(null);
  const reveal = useCallback((key) => {
    const el = sectionEls.current[key];
    const scroller = scrollerRef.current;
    if (!el || !scroller) return;
    const sticky = scroller.querySelector('[data-pin-bar]')?.getBoundingClientRect().height ?? 0;
    const top = scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - sticky - 8;
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    else scroller.scrollTop = Math.max(0, top);
    setFlash(key);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }, []);
  useEffect(() => () => {
    clearTimeout(flashTimer.current);
    clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const latest = samplesAll[samplesAll.length - 1] || null;
  const nowS = useNowS(active, Math.max(1, intervalS) * 1000);
  // Live: the axis ends NOW once the data is late, so the missing minutes show at the right edge.
  // Not measuring (no phone): the last session's record, ending at its last sample.
  const stale = active && latest != null && isStale(latest.t, nowS, intervalS);
  const liveEnd = stale ? nowS : latest?.t ?? nowS;
  const liveSamples = useMemo(() => inRange(samplesAll, rangeMinutes, liveEnd), [samplesAll, rangeMinutes, liveEnd]);
  // The headline numbers always say how it is NOW; the charts and tables follow the live range, or the window the user
  // dragged out (their processes, streams and statistics are then those of that window).
  const zoomed = zoom && zoom[1] > liveEnd - rangeMinutes * 60 ? zoom : null;
  const end = zoomed ? zoomed[1] : liveEnd;
  const start = zoomed ? zoomed[0] : liveEnd - rangeMinutes * 60;
  const samples = useMemo(
    () => (zoomed ? samplesAll.filter((s) => s.t >= zoomed[0] && s.t <= zoomed[1]) : liveSamples),
    [samplesAll, liveSamples, zoomed],
  );
  const markers = useMemo(() => markersAll.filter((m) => m.t >= start && m.t <= end), [markersAll, start, end]);
  // The selected moment, while it is still on the axis (it scrolls out of a live range like any sample).
  const pinned = useMemo(
    () => (pinnedT != null && pinnedT >= start && pinnedT <= end ? sampleAt(samples, pinnedT, intervalS) : null),
    [samples, pinnedT, start, end, intervalS],
  );
  const chooseRange = (minutes) => {
    setZoom(null);
    setRange(minutes);
  };

  // Headline numbers ---------------------------------------------------------------------------------------------
  const temp = bodyTemp(latest);
  const tempSev = tempSeverity(temp);
  const slope = slopePerMin(liveSamples.filter((s) => s.t >= liveEnd - 300).map((s) => [s.t, bodyTemp(s)]));
  const lastMin = liveSamples.filter((s) => s.t >= liveEnd - 60);
  const cpuNow = mean(lastMin, (s) => s.cpu?.total);
  const opendexNow = mean(lastMin, (s) => groupValue(s, 'opendex'));
  const power = powerLabel(latest?.battery);
  const heavyRate = adb.filter((r) => r.heavy).reduce((acc, r) => acc + r.per_min, 0);
  const totalRate = adb.reduce((acc, r) => acc + r.per_min, 0);
  const trendOf = (pick) => liveSamples.slice(-36).map(pick);
  const thermal = THERMAL_LEVELS[latest?.thermal] || null;

  // Chart configuration ---------------------------------------------------------------------------------------
  const tempSeries = useMemo(() => TEMP_SERIES.map((s) => ({ ...s, value: (smp) => bodyTemp(smp) })), []);
  const tempDomain = useMemo(() => {
    const values = samples.map((s) => bodyTemp(s)).filter((v) => Number.isFinite(v));
    if (!values.length) return [34, 48];
    // Always frame both thresholds so a reading is read against them, not against an auto-zoomed axis.
    const lo = Math.floor(Math.min(...values, TEMP_WARN_C - 4) - 1);
    const hi = Math.ceil(Math.max(...values, TEMP_CRITICAL_C) + 1);
    return [lo, hi];
  }, [samples]);
  // Hidden owners leave the stack (and the axis follows what is shown); colours stay with their owner.
  const cpuSeries = useMemo(
    () => GROUPS.filter((g) => !hiddenGroups.has(g.key)).map((g) => ({ ...g, value: (smp) => groupValue(smp, g.key) })),
    [hiddenGroups],
  );
  const cpuDomain = useMemo(() => {
    const peak = Math.max(5, ...samples.map((s) => cpuSeries.reduce((acc, g) => acc + (groupValue(s, g.key) || 0), 0)));
    const step = peak < 20 ? 5 : 10;
    return [0, Math.min(100, Math.ceil(peak / step) * step + step)];
  }, [samples, cpuSeries]);
  const cpuTotal = useCallback(
    (smp) => {
      const values = cpuSeries.map((g) => groupValue(smp, g.key)).filter((v) => Number.isFinite(v));
      return values.length ? values.reduce((a, b) => a + b, 0) : null;
    },
    [cpuSeries],
  );
  const tempStats = useMemo(() => rangeStats(samples, bodyTemp), [samples]);
  const cpuStats = useMemo(() => rangeStats(samples, cpuTotal), [samples, cpuTotal]);
  // Android's own thermal limit, shaded on the temperature chart: when the phone was held back, not only how hot it was.
  const thermalBands = useMemo(
    () => thermalSpans(samples, gapSeconds(intervalS)).map((sp) => ({ ...sp, color: SEVERITY[THERMAL_LEVELS[sp.level].severity]?.color })),
    [samples, intervalS],
  );
  // What else was going on at the moment under the crosshair — read on the chart that shows only one of them.
  const tempDetail = (smp) => {
    const parts = [];
    if (Number.isFinite(smp.cpu?.total) || Number.isFinite(smp.battery?.power_w)) {
      parts.push(t('telemetry.ipucu_isi_baglam', { cpu: fmt(smp.cpu?.total, 0), power: fmt(smp.battery?.power_w, 1) }));
    }
    if (THERMAL_LEVELS[smp.thermal] && smp.thermal !== 'none') parts.push(t('telemetry.android_termal', { value: THERMAL_LEVELS[smp.thermal].label }));
    return parts.join(' · ') || null;
  };
  const cpuDetail = (smp) => {
    const top = [...(smp.procs || [])].sort((a, b) => b.cpu - a.cpu)[0];
    return top && top.cpu >= 1 ? t('telemetry.ipucu_en_yogun', { name: top.label, value: fmt(top.cpu, 0) }) : null;
  };
  const peakOf = (stats) => (stats.max == null ? null : { t: stats.maxT, value: stats.max });
  const groupNow = Object.fromEntries(GROUPS.map((g) => [g.key, `%${fmt(mean(lastMin, (s) => groupValue(s, g.key)), 0)}`]));
  const toggleGroup = (key) => {
    setHiddenGroups((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else if (next.size < GROUPS.length - 1) next.add(key); // at least one owner stays on the chart
      return next;
    });
    setHighlight(null);
  };

  const encodeNow = encodeLoad(latest);

  // Details follow the selected moment, else the latest sample.
  const focus = pinned || latest;
  const procsAll = useMemo(() => sortProcesses(processTable(samples, focus), procSort), [samples, focus, procSort]);
  const procs = procsOpen ? procsAll : procsAll.slice(0, PROCS_SHOWN);
  const streams = focus?.streams || [];
  const recentAll = useMemo(() => [...markers].reverse(), [markers]);
  const recentMarkers = eventsOpen ? recentAll : recentAll.slice(0, EVENTS_SHOWN);
  const maxRate = Math.max(1, ...adb.map((r) => r.per_min));
  const groupMeta = Object.fromEntries(GROUPS.map((g) => [g.key, g]));
  const momentLabel = pinned ? t('telemetry.o_an_saat', { time: fmtTime(pinned.t) }) : null;

  // A moment picked anywhere but the event list (a chart click, a peak) clears the clicked event: it is no longer "the" selected one.
  const pinMoment = useCallback((tm) => { setPickedId(null); setPinnedT(tm); }, []);
  // Selected event / the same app's other events / other apps' events (loadModel.eventFocus) — in the list and as ticks on the charts.
  const focusOfEvents = useMemo(() => eventFocus(markers, pinned, pickedId, intervalS), [markers, pinned, pickedId, intervalS]);

  // Every chart: one crosshair, one selected moment.
  const chartProps = {
    samples, start, end, markers, intervalS, hoverT, onHoverT: setHoverT,
    pinnedT: pinned ? pinned.t : null, onPinT: pinMoment, stale: loading && samples.length > 0,
    markerTone: focusOfEvents.active ? focusOfEvents.tone : undefined,
    onBrush: (win) => setZoom(win),
  };
  const pinPeak = (stats) => stats.maxT != null && pinMoment(stats.maxT);
  const fmtSpan = (a, b) => `${fmtClock(a)}–${fmtClock(b)}`;

  // The table as text for a spreadsheet (tab-separated): the numbers of the range, newest first.
  const tableColumns = [
    { key: 't', label: t('telemetry.saat'), render: (r) => <span className="font-mono tabular-nums">{fmtTime(r.t)}</span>, copy: (r) => fmtTime(r.t) },
    { key: 'bt', label: t('telemetry.pil_c'), align: 'right', render: (r) => fmt(bodyTemp(r), 1), copy: (r) => fmt(bodyTemp(r), 1) },
    { key: 'soc', label: t('telemetry.islemci_c'), align: 'right', render: (r) => fmt(r.temp?.soc, 1), copy: (r) => fmt(r.temp?.soc, 1) },
    { key: 'cpu', label: t('telemetry.islemci_2'), align: 'right', render: (r) => fmt(r.cpu?.total, 0), copy: (r) => fmt(r.cpu?.total, 0) },
    ...GROUPS.map((g) => ({
      key: g.key,
      label: `${g.label} %`,
      align: 'right',
      render: (r) => fmt(groupValue(r, g.key), 1),
      copy: (r) => fmt(groupValue(r, g.key), 1),
    })),
    { key: 'w', label: t('telemetry.guc_w'), align: 'right', render: (r) => fmt(r.battery?.power_w, 1), copy: (r) => fmt(r.battery?.power_w, 1) },
    { key: 'mpx', label: t('telemetry.kodlama_mpx'), align: 'right', render: (r) => fmt(encodeLoad(r).mpx, 1), copy: (r) => fmt(encodeLoad(r).mpx, 1) },
    { key: 'mbps', label: t('common.mbps'), align: 'right', render: (r) => fmt(encodeLoad(r).mbps, 1), copy: (r) => fmt(encodeLoad(r).mbps, 1) },
    {
      key: 'thermal',
      label: t('telemetry.android_termal_sutun'),
      render: (r) => THERMAL_LEVELS[r.thermal]?.label ?? '—',
      copy: (r) => THERMAL_LEVELS[r.thermal]?.label ?? '—',
    },
  ];
  const tableRows = useMemo(
    () => (tableView ? [...samples].reverse().map((s) => ({ ...s, id: s.t })) : []),
    [samples, tableView],
  );
  const copyTable = async () => {
    const text = [tableColumns.map((c) => c.label), ...tableRows.map((r) => tableColumns.map((c) => c.copy(r)))].map((row) => row.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      /* the clipboard is not available (no permission): nothing was copied, the button stays as it was */
    }
  };

  return (
    <motion.section
      ref={shellRef}
      {...motionProps}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      aria-label={t('telemetry.telefon_yuku')}
      data-taskbar-portal="true"
      data-monitoring={enabled ? 'on' : 'off'}
      style={{ zIndex: Z_INDEX.flyout }}
      className={cn(
        'absolute bottom-[calc(100%+16px)] right-4 z-flyout flex flex-col overflow-hidden rounded-2xl border border-taskbar-border bg-popover text-popover-foreground shadow-2xl transition-[width] duration-300 ease-[cubic-bezier(0.3,0,0.15,1)] motion-reduce:transition-none sm:right-24 sm:bg-popover/95 sm:liquid-edge',
        // Measuring on: the full dashboard. Off: a small card that is only as tall as what it shows (useHeightMorph slides between the two).
        enabled
          ? 'h-[min(760px,calc(100vh-82px))] w-[min(780px,calc(100vw-32px))]'
          : 'max-h-[min(760px,calc(100vh-82px))] w-[min(440px,calc(100vw-32px))]',
      )}
    >
      {!enabled ? (
        <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, delay: 0.06 }} className="flex min-h-0 flex-1 flex-col">
          <LoadIdle markers={markersAll} adb={adb} adbTop={adbTop} bound={bound} busy={switching} onToggle={setMonitoring} />
        </motion.div>
      ) : (
      <motion.div key="full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, delay: 0.06 }} className="flex min-h-0 flex-1 flex-col">
      <LoadPanelHeader
        {...{ stale, active, latest, lastError, nowS, intervalS, zoomed, setZoom, fmtSpan, rangeMinutes, chooseRange, tableView, setTableView, switching }}
        onToggleMonitoring={setMonitoring}
      />

      <div
        ref={scrollerRef}
        data-load-scroller
        className={cn('min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden dex-scroll px-3.5 pb-3.5 [scrollbar-gutter:stable_both-edges]', !pinned && 'pt-3.5', loading && samples.length > 0 && 'opacity-80')}
      >
        {/* The selected moment: a summary of it, and the way back to live */}
        {pinned && (
          <div
            data-pin-bar
            role="status"
            className="sticky top-0 z-20 -mx-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 bg-popover/95 px-3.5 py-2 text-[10.5px] liquid-edge"
          >
            <span className="flex items-center gap-1.5 font-semibold text-foreground">
              <Crosshair className="size-3.5" strokeWidth={2.2} aria-hidden="true" />
              {t('telemetry.secili_an', { time: fmtTime(pinned.t) })}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {t('telemetry.secili_ozet', { temp: fmt(bodyTemp(pinned), 1), cpu: fmt(pinned.cpu?.total, 0), opendex: fmt(groupValue(pinned, 'opendex'), 0) })}
              {encodeLoad(pinned).count > 0 && ` · ${t('telemetry.secili_kodlama', { mpx: fmt(encodeLoad(pinned).mpx, 0), mbps: fmt(encodeLoad(pinned).mbps, 1) })}`}
            </span>
            <button
              type="button"
              onClick={() => pinMoment(null)}
              className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-full bg-background px-2.5 py-1 text-[10px] font-semibold text-foreground ring-1 ring-border/70 transition-colors hover:bg-accent/60"
            >
              <X className="size-3" aria-hidden="true" />
              {t('telemetry.canliya_don')}
            </button>
          </div>
        )}

        {error && !samples.length && (
          <p className="rounded-2xl bg-destructive/10 px-3 py-2 text-[10.5px] text-destructive">{error}</p>
        )}
        {lastError && (
          <div role="alert" className="flex gap-2 rounded-2xl bg-background px-3 py-2 ring-1 ring-border/70">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" style={{ color: 'var(--viz-warning)' }} strokeWidth={2.2} aria-hidden="true" />
            <div className="min-w-0 text-[10.5px] leading-[15px]">
              <p className="font-semibold text-foreground">{t('telemetry.telefon_olcum_komutunu_reddetti')}</p>
              <p className="mt-0.5 break-words font-mono text-[10.5px] text-muted-foreground">{lastError}</p>
            </div>
          </div>
        )}

        {/* Headline: the one number, then three supporting tiles — each takes you to its section */}
        <LoadHeadline {...{ reveal, temp, tempSev, slope, latest, thermal, cpuNow, opendexNow, trendOf, power, encodeNow }} />

        <Section title={t('telemetry.neden_isiniyor')} icon={Flame}>
          <Findings insights={insights} onGo={reveal} />
        </Section>

        <LoadCharts
          {...{ tableView, sectionRef, flash, copyTable, copied, tableColumns, tableRows, tempStats, pinPeak, chartProps, rangeMinutes, temp,
            tempSeries, tempDomain, thermalBands, peakOf, tempDetail, groupNow, hiddenGroups, setHighlight, toggleGroup, cpuStats, cpuNow,
            cpuSeries, highlight, cpuDomain, cpuDetail, samples, encodeNow, pinned, latest }}
        />

        <LoadDetails
          {...{ momentLabel, procsBox, procsOpen, procSort, setProcSort, setHighlight, hiddenGroups, groupMeta, pinned, procs, procsAll,
            toggleList, setProcsOpen, streams, sectionRef, flash, totalRate, heavyRate, adb, maxRate, adbTop }}
        />

        {/* Events: hover = that moment on every chart; click = select it */}
        <LoadEvents
          {...{ sectionRef, flash, recentAll, focusOfEvents, eventsBox, eventsOpen, recentMarkers, pinMoment, setPickedId, setPinnedT, setHoverT,
            toggleList, setEventsOpen }}
        />

        <p className="px-0.5 pb-1 text-[10.5px] leading-[13px] text-muted-foreground">
          {latest?.sources && <>{t('telemetry.kaynaklar_sourcestext', { sourcesText: sourcesText(latest.sources) })}<br /></>}
          {t('telemetry.olcumun_kendi_maliyeti_value_sn_de', { value: fmt(intervalS, 0), value2: latest?.probe_ms != null && ` (~${fmt(latest.probe_ms, 0)} ms)` })}
          <span className="font-mono"> {' '}{t('telemetry.logs_telemetry_tarih_jsonl')}</span>.
        </p>
      </div>
      </motion.div>
      )}
    </motion.section>
  );
}

export default DeviceLoadPanel;
