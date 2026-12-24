import React from 'react';
import { Activity, LineChart, Table2, X, ZoomIn } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { SegmentedControl } from '../../ui/SegmentedControl.jsx';
import { RANGES, fmt, fmtClock } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { agoText } from './panelParts.jsx';
import LoadMonitorSwitch from './LoadMonitorSwitch.jsx';

/** Title and live state on the left; the zoom chip, the time range and the chart / table switch on the right. */
export default function LoadPanelHeader({
  stale, active, latest, lastError, nowS, intervalS, zoomed, setZoom, fmtSpan, rangeMinutes, chooseRange, tableView, setTableView,
  switching, onToggleMonitoring,
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/70 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden="true">
          <Activity className="size-[18px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
        <h2 className="text-[15px] font-semibold leading-5 tracking-[-0.015em]">{t('telemetry.telefon_yuku_2')}</h2>
        <p className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
          <span
            className={cn(
              'inline-block size-1.5 rounded-full',
              stale ? 'bg-[var(--viz-warning)]' : active ? 'bg-status-active animate-pulse' : 'bg-muted-foreground/50',
            )}
            aria-hidden="true"
          />
          {stale && !lastError
            ? t('telemetry.veri_gelmiyor', { fmtClock: fmtClock(latest.t), ago: agoText(nowS - latest.t) })
            : active && latest && !lastError
            ? t('telemetry.canli_value_sn_de_bir_olculuyor_son', { value: fmt(intervalS, 0), fmtClock: fmtClock(latest.t) })
            : active && lastError
              ? t('telemetry.olcum_alinamiyor_nedeni_asagida')
              : active
                ? t('telemetry.ilk_olcum_bekleniyor')
                : latest
                  ? t('telemetry.cihaz_bagli_degil_son_oturumun_kaydi')
                  : t('telemetry.cihaz_baglaninca_olcum_baslar')}
        </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {zoomed && (
          <button
            type="button"
            onClick={() => setZoom(null)}
            title={t('telemetry.yakinlastirmayi_sifirla')}
            aria-label={`${fmtSpan(zoomed[0], zoomed[1])} — ${t('telemetry.yakinlastirmayi_sifirla')}`}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-primary/10 px-3 text-[11px] font-semibold tabular-nums text-foreground ring-1 ring-border/70 transition-colors hover:bg-accent/60"
          >
            <ZoomIn className="size-3" aria-hidden="true" />
            {fmtSpan(zoomed[0], zoomed[1])}
            <X className="size-3 text-muted-foreground" aria-hidden="true" />
          </button>
        )}
        <SegmentedControl
          label={t('telemetry.zaman_araligi')}
          options={RANGES.map((r) => ({ value: r.minutes, label: r.label }))}
          value={rangeMinutes}
          onChange={chooseRange}
          size="md"
        />
        <button
          type="button"
          onClick={() => setTableView(!tableView)}
          aria-pressed={tableView}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors cursor-pointer',
            tableView ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-accent/60 hover:text-foreground',
          )}
        >
          {tableView ? <LineChart className="size-3" aria-hidden="true" /> : <Table2 className="size-3" aria-hidden="true" />}
          {tableView ? t('telemetry.grafik') : t('telemetry.tablo')}
        </button>
        <LoadMonitorSwitch on busy={switching} onToggle={onToggleMonitoring} />
      </div>
    </header>
  );
}
