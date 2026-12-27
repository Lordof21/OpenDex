// Pil sayfası (QuickSettings view 'battery'): pilin NE olduğu (sağlık, kapasite, döngü), NE yaptığı (kim şarj ediyor, ne hızla,
// ne zamana dek) ve nasıl hissettirdiği (sıcaklık, koruma). Veri daemon'dan (battery_health) gelir; backend hesaplar
// (device/battery_health.py), burası yalnızca gösterir — ölçülemeyen değer "—" olur, uydurulmaz.

import React, { useCallback, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  Activity, BatteryCharging, BatteryMedium, Calendar, Cpu, HeartPulse, Info, Plug, RefreshCw, ShieldCheck, Thermometer, TriangleAlert, Zap,
} from 'lucide-react';
import { cn } from '../lib/utils.js';
import { usePanelLook } from './PanelShell.jsx';
import { Fact } from '../ui/Bento.jsx';
import { useSystemStore } from '../state/systemStore.js';
import { batteryTemperatureC } from '../state/deviceThermal.js';
import {
  HEALTH_TITLE, MISSING, capacityText, chargeSourceText, diagnosisText, etaText, formatDate, formatMah, healthText,
  powerText, protectionText, sessionText, statusLabel, temperatureText,
} from '../state/batteryView.js';
import { t } from '../i18n/index.js';

// The page reads the full report when it opens and when the phone pushes a battery change (device_battery_update, sent only
// when something differs), but not more often than this; the slow timer is only the safety net for a push that never came.
const MIN_REFRESH_MS = 15000;
const SAFETY_MS = 60000;

/** In the tray panel (fixed height) the rows share what is left: taller when there are few, tighter when there are many. */
function Row({ icon: Icon, label, value, tone, title }) {
  const compact = usePanelLook();
  return (
    <div className={cn('flex items-center border-b border-border/50 last:border-b-0', compact ? 'min-h-[30px] max-h-10 flex-1 gap-2.5 py-1' : 'gap-3 py-2')} title={title}>
      <span className={cn('grid shrink-0 place-items-center rounded-full bg-background/85 shadow-sm', compact ? 'size-6' : 'size-7', tone)}>
        <Icon className="size-3.5" />
      </span>
      <span className={cn('shrink-0 text-muted-foreground', compact ? 'text-[11.5px]' : 'text-[11px]')}>{label}</span>
      <span className={cn('ml-auto min-w-0 break-words text-right font-bold tabular-nums text-foreground', compact ? 'text-[11.5px] leading-[14px]' : 'font-mono text-[11px]')} title={String(value)}>{value}</span>
    </div>
  );
}

function Notice({ tone, children }) {
  const warn = tone === 'warn';
  const Icon = warn ? TriangleAlert : Info;
  return (
    <p
      role={warn ? 'alert' : 'status'}
      data-morph-fade
      className={cn(
        'mt-2 flex items-start gap-2 rounded-2xl border px-2.5 py-1.5 text-[11px] leading-snug',
        warn ? 'border-warning/40 bg-warning/10 text-foreground' : 'border-border/60 bg-muted/40 text-muted-foreground',
      )}
    >
      <Icon className={cn('mt-px size-3.5 shrink-0', warn ? 'text-warning' : 'text-muted-foreground')} />
      <span>{children}</span>
    </p>
  );
}

/** A block of rows. In the tray panel it takes its share of the height by the number of rows it holds. */
function Group({ children }) {
  const compact = usePanelLook();
  const rows = React.Children.toArray(children).filter(Boolean).length;
  return (
    <div
      data-morph-fade
      className={cn('mt-2 overflow-hidden rounded-2xl border border-border/70', compact ? 'flex flex-col bg-card px-2.5 shadow-xs' : 'bg-muted/40 px-3')}
      style={compact ? { flex: `${rows} 0 auto`, maxHeight: rows * 40 + 2 } : undefined}
    >
      {children}
    </div>
  );
}

export default function BatteryDetail() {
  const compact = usePanelLook();
  // In the tray panel the figure sits in the screen's one ink block.
  const chip = compact ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-status-active/15 text-status-active';
  const info = useSystemStore((s) => s.batteryInfo);
  const report = useSystemStore((s) => s.batteryHealth);
  const fetchHealth = useSystemStore((s) => s.fetchBatteryHealth);

  const lastRead = useRef(0);
  const read = useCallback(() => {
    lastRead.current = Date.now();
    fetchHealth?.();
  }, [fetchHealth]);

  useEffect(() => {
    read();
    const id = setInterval(read, SAFETY_MS);
    return () => clearInterval(id);
  }, [read]);

  useEffect(() => {
    if (info && Date.now() - lastRead.current >= MIN_REFRESH_MS) read();
  }, [info, read]);

  // The 5-second push is already here while the full report is on its way (or when the phone helper is too old for it).
  const level = report?.level ?? info?.level ?? null;
  const status = report?.status ?? (info ? (info.is_charging ? 'charging' : 'discharging') : 'unknown');
  const charging = report?.charging;
  const thermal = report?.thermal;
  const batteryC = thermal?.battery_c ?? batteryTemperatureC(info);
  const voltage = report?.voltage_v ?? (info?.voltage_mv ? info.voltage_mv / 1000 : null);
  const eta = etaText(charging?.eta);
  const protection = protectionText(report?.protection);
  const session = sessionText(report?.session);
  const diagnoses = (report?.diagnoses || []).map((code) => ({ code, ...diagnosisText(code, report) })).filter((d) => d.text);
  const capacity = report?.capacity;

  return (
    <div className={cn('no-scrollbar min-h-0 flex-1 overflow-y-auto pb-1', compact && 'flex flex-col')} data-testid="battery-detail">
      <div className={cn('relative mt-2 rounded-2xl border', compact ? 'shrink-0 border-transparent px-3.5 py-3 text-primary-foreground' : 'border-border/70 bg-muted/50 p-3')}>
        {/* The ink is a layer of its own: it appears while the figure flies in over it. */}
        {compact && <span data-morph-fade aria-hidden="true" className="absolute inset-0 rounded-2xl bg-primary" />}
        <div className="relative flex items-center gap-2.5">
          <span data-morph-fade className={cn('grid size-9 place-items-center rounded-full', chip)}>
            {status === 'charging' ? <BatteryCharging className="size-[18px]" /> : <BatteryMedium className="size-[18px]" />}
          </span>
          {/* The figure arrives from the round battery control: the same typeface at both ends. */}
          <span data-fly="figure" data-fly-ink={compact ? '' : undefined} className={cn('font-semibold leading-none tabular-nums', compact ? 'text-[32px]' : 'font-mono text-[26px]')}>
            {level != null ? `%${level}` : MISSING}
          </span>
          <span data-morph-fade className={cn('ml-auto rounded-full px-2 py-1 text-[11px] font-semibold', chip)}>
            {statusLabel(status)}
          </span>
        </div>
        <div data-morph-fade className={cn('relative h-2 overflow-hidden rounded-full', compact ? 'mt-3 bg-primary-foreground/20' : 'mt-3 bg-background/80')}>
          <motion.div
            className={cn('h-full rounded-full', compact ? 'bg-primary-foreground' : 'bg-status-active')}
            initial={{ width: 0 }}
            animate={{ width: `${level ?? 0}%` }}
            transition={{ type: 'spring', stiffness: 240, damping: 32 }}
          />
        </div>
        <div data-morph-fade className={cn('relative mt-2 flex items-baseline justify-between gap-2', compact ? 'text-[11px] text-primary-foreground/60' : 'text-[11px] text-muted-foreground')}>
          <span data-testid="battery-capacity">
            {Number.isFinite(capacity?.now_mah) ? `${formatMah(capacity.now_mah)}${Number.isFinite(capacity?.full_mah) ? ` / ${formatMah(capacity.full_mah)}` : ''} mAh` : MISSING}
          </span>
          {eta && <span data-testid="battery-eta" className="text-right">{eta}</span>}
        </div>
      </div>

      {diagnoses.map((d) => (
        <Notice key={d.code} tone={d.tone}>{d.text}</Notice>
      ))}

      {/* The four figures that move, as tiles; what is true for longer, as rows under them. */}
      {compact && (
        <div data-morph-fade className="mt-2 grid shrink-0 grid-cols-2 gap-2">
          <Fact icon={Activity} label={charging?.direction === 'out' ? t('taskbar.anlik_tuketim') : t('taskbar.sarj_gucu')} value={powerText(charging)} />
          <Fact icon={Thermometer} label={t('taskbar.pil_sicakligi')} value={temperatureText(batteryC, thermal?.battery_state, { battery: true })} />
          <Fact icon={Zap} label={t('taskbar.voltaj')} value={voltage ? `${voltage.toFixed(2)} V` : MISSING} />
          {Number.isFinite(thermal?.soc_c)
            ? <Fact icon={Cpu} label={t('taskbar.islemci_soc')} value={temperatureText(thermal.soc_c, thermal.soc_state)} />
            : <Fact icon={HeartPulse} label={t('taskbar.pil_sagligi')} value={healthText(report?.health)} />}
        </div>
      )}
      <Group>
        <Row icon={Plug} label={t('taskbar.sarj_kaynagi')} value={chargeSourceText(charging)} tone="text-status-active" />
        {!compact && <Row icon={Activity} label={charging?.direction === 'out' ? t('taskbar.anlik_tuketim') : t('taskbar.sarj_gucu')} value={powerText(charging)} tone="text-window-expand" />}
        {!compact && <Row icon={Zap} label={t('taskbar.voltaj')} value={voltage ? `${voltage.toFixed(2)} V` : MISSING} tone="text-primary" />}
        {!compact && (
          <Row
            icon={Thermometer}
            label={t('taskbar.pil_sicakligi')}
            value={temperatureText(batteryC, thermal?.battery_state, { battery: true })}
            tone="text-window-close"
          />
        )}
        {!compact && Number.isFinite(thermal?.soc_c) && (
          <Row icon={Cpu} label={t('taskbar.islemci_soc')} value={temperatureText(thermal.soc_c, thermal.soc_state)} tone="text-muted-foreground" />
        )}
        {protection && <Row icon={ShieldCheck} label={t('taskbar.pil_korumasi')} value={protection} tone="text-status-active" title={t('taskbar.telefonun_ayari_sinirin_su_an')} />}
        {session && <Row icon={RefreshCw} label={t('taskbar.bu_oturumda')} value={session} tone="text-primary" title={t('taskbar.opendex_baglandigindan_beri_pilin')} />}
      </Group>

      <Group>
        <Row
          icon={HeartPulse}
          label={t('taskbar.pil_sagligi')}
          value={healthText(report?.health)}
          tone="text-status-active"
          title={report?.health ? HEALTH_TITLE[report.health.source] : t('taskbar.bu_telefon_pil_sagligini_bildirmiyor')}
        />
        <Row icon={Cpu} label={t('taskbar.kapasite')} value={capacityText(capacity)} tone="text-muted-foreground" />
        {report?.cycles != null && <Row icon={RefreshCw} label={t('taskbar.sarj_dongusu')} value={`${report.cycles}`} tone="text-muted-foreground" />}
        {report?.first_use && (
          <Row
            icon={Calendar}
            label={t('taskbar.ilk_kullanim')}
            value={t('taskbar.formatdate_age_days_gun', { formatDate: formatDate(report.first_use.at_ms), age_days: report.first_use.age_days })}
            tone="text-muted-foreground"
          />
        )}
        {report?.technology && <Row icon={Cpu} label={t('taskbar.pil_kimyasi')} value={report.technology} tone="text-muted-foreground" />}
      </Group>

      {report?.limited && (
        <Notice tone="info">
          {t('taskbar.yardimci_eski_guncelle')}
        </Notice>
      )}
      {report && report.ok === false && <Notice tone="info">{t('taskbar.pil_ayrintilari_su_an_okunamiyor')}</Notice>}
    </div>
  );
}
