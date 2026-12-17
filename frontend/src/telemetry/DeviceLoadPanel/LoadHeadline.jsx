import React from 'react';
import { Activity, BatteryCharging, Cpu, Thermometer, Zap } from 'lucide-react';
import { SEVERITY, encodeLoad, fmt } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { SeverityChip, StatTile } from './panelParts.jsx';

/** The one number (felt temperature) and three tiles: CPU, power, the video stream. Each takes you to its section. */
export default function LoadHeadline({ reveal, temp, tempSev, slope, latest, thermal, cpuNow, opendexNow, trendOf, power, encodeNow }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.35fr_1fr_1fr_1fr]">
      <button
        type="button"
        onClick={() => reveal('temp')}
        aria-label={t('telemetry.bolume_git', { name: t('telemetry.sicaklik_hissedilen') })}
        className="group flex cursor-pointer flex-col justify-between gap-2 rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs text-left outline-none transition-colors hover:border-border hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center justify-between gap-2 text-[10.5px] font-medium text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Thermometer className="size-3.5" strokeWidth={2} aria-hidden="true" />
            {t('telemetry.sicaklik_hissedilen')}
          </span>
          {tempSev && <SeverityChip severity={tempSev} />}
        </span>
        <span className="text-[44px] font-semibold leading-none tracking-tight text-foreground">
          {fmt(temp, 1)}
          <span className="ml-1 text-[16px] font-medium text-muted-foreground">{t('telemetry.c')}</span>
        </span>
        <span className="text-[10.5px] text-muted-foreground">
          {slope == null
            ? t('telemetry.egilim_icin_en_az_1_dk_veri_gerekiyor')
            : t('telemetry.egilim_son_5_dk', { value: `${slope >= 0 ? '+' : ''}${fmt(slope, 2)}` })}
          {latest?.temp?.soc != null && t('telemetry.islemci_value_c', { value: fmt(latest.temp.soc, 0) })}
        </span>
        {thermal && (
          <span className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground" title={t('telemetry.android_termal_ipucu')}>
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: SEVERITY[thermal.severity]?.color }} aria-hidden="true" />
            {t('telemetry.android_termal', { value: thermal.label })}
          </span>
        )}
      </button>
      <StatTile
        icon={Cpu}
        label={t('telemetry.islemci')}
        value={`%${fmt(cpuNow, 0)}`}
        sub={t('telemetry.opendex_payi_value_son_1_dk', { value: fmt(opendexNow, 0) })}
        trend={trendOf((s) => s.cpu?.total)}
        onClick={() => reveal('cpu')}
      />
      {power.value == null ? (
        // No current reading on this phone (vendor denies it to shell): the level is the honest number.
        <StatTile
          icon={latest?.battery?.charging ? BatteryCharging : Zap}
          label={t('common.pil')}
          value={latest?.battery?.level != null ? `%${latest.battery.level}` : '—'}
          sub={power.text}
          trend={trendOf((s) => s.battery?.level)}
          onClick={() => reveal('temp')}
        />
      ) : (
        <StatTile
          icon={latest?.battery?.charging ? BatteryCharging : Zap}
          label={t('telemetry.pil_gucu')}
          value={`${power.value > 0 ? '+' : ''}${fmt(power.value, 1)}`}
          unit="W"
          sub={`${power.text}${latest?.battery?.level != null ? ` · %${latest.battery.level}` : ''}`}
          trend={trendOf((s) => s.battery?.power_w)}
          onClick={() => reveal('temp')}
        />
      )}
      {/* The video stream is the biggest thing OpenDeX asks of the phone: it belongs with the headline numbers
          (the background commands are OpenDeX's own overhead and live in their section). */}
      <StatTile
        icon={Activity}
        label={t('telemetry.akis_karo')}
        value={fmt(encodeNow.mpx, 0)}
        unit="Mpx/s"
        sub={t('telemetry.akis_karo_alt', { mbps: fmt(encodeNow.mbps, 1), count: encodeNow.count })}
        trend={trendOf((s) => encodeLoad(s).mpx)}
        onClick={() => reveal('encode')}
      />
    </div>
  );
}
