// The device centre (taskbar panel, and the tray panel's phone screen) — docs/design/DEVICE_MANAGER.md §6.
//
//   The phone as a drawing filled to its battery, its name and what the link is doing; USB and Wi-Fi as two tiles; how Wi-Fi is
//   carried and the live readings, each a tile that grows into its page; the other phones; disconnect and add. Nothing scrolls.
//   With no phone: why, and the one button to the connect dialog.
//
// Actions live in devices/deviceHubStore.js, the model of a physical phone in devices/deviceModel.js. What cannot be measured is "—".
import React, { useContext, forwardRef, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, Cpu, Gauge, Loader2, LockKeyhole, LockKeyholeOpen, MousePointerClick, Plus, RotateCw, Smartphone, Thermometer, Unplug, Usb, Wifi, WifiOff, Zap } from 'lucide-react';
import { EmbeddedPanel } from './PanelShell.jsx';
import SubBar from '../flyout/SubBar.jsx';
import { Fact, GoTile, PANEL_SIZE, PRESS, TILE } from '../ui/Bento.jsx';
import { MorphStage } from '../ui/Morph.jsx';
import { Z_INDEX } from '../ui/zIndex.js';
import { cn } from '../lib/utils.js';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { resolveAppDisplayName } from '../desktop/appRegistry.js';
import { LOCUS_LABEL, appsByLocus, formatCores, formatPercent, startTelemetry, streamSummary, systemCpuResidual, useTelemetry } from '../media/telemetry.js';
import AppIcon from '../ui/AppIcon.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { THERMAL_LABEL, batteryTemperatureC, formatTemperature, thermalTone } from '../state/deviceThermal.js';
import { useSystemStore } from '../state/systemStore.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { useCompanionStore } from '../devices/companionStore.js';
import { useDevices, useWatchKnownDevices } from '../devices/useDevices.js';
import { LINK_USB, LINK_WIFI, WAY_APP, WAY_PLAIN, appLine, linkChoices, wayOf, wifiWays } from '../devices/deviceModel.js';
import { BUSY_TEXT, TONE_TEXT, WAY_TEXT, linkLabel, statusLine, suggestsUsb } from '../devices/deviceText.js';
import { EASE, InlineNote, LinkSwitcher, PortChip, ProgressStrip, WayList } from '../devices/DeviceParts.jsx';
import { DeviceInteractionProvider, useDeviceInteractions } from '../devices/DeviceInteractions.jsx';
import { DeviceName, DeviceSection, GroupConfirm, MoreButton } from '../devices/DeviceList.jsx';
import { syncDeviceState } from '../wireless/deviceState.js';
import { t } from '../i18n/index.js';

/** Taskbar'daki telefon düğmesi: model/seri + hat. */
export function DeviceTrayButton({ open, onOpen, className }) {
  const { active } = useDevices();
  const wireless = active?.activeLink?.transport === LINK_WIFI;
  const busy = active && ['binding', 'switching', 'reconnecting'].includes(active.status);
  const LinkIcon = busy ? Loader2 : !active ? WifiOff : wireless ? Wifi : Usb;
  const status = statusLine(active);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={active ? t('devices.tray_label', { name: active.name, status: status.text }) : t('taskbar.cihaz_merkezi_cihaz_bagli_degil')}
      aria-expanded={open}
      data-tooltip={active ? `${active.name} · ${status.text}` : t('common.cihaz_bagli_degil')}
      className={cn(
        // Sağ küme kuralları (Taskbar.jsx): 10 px yarıçap, dış boşluk yok (aralığı kapsül ya da küme verir), klavye odak halkası.
        'relative inline-flex h-8 shrink-0 cursor-pointer select-none items-center gap-1 self-center rounded-[9px] px-1.5 text-taskbar-foreground outline-none transition-colors duration-150 hover:bg-accent/65 focus-visible:ring-2 focus-visible:ring-ring',
        open && 'bg-accent text-accent-foreground',
        className
      )}
    >
      <span className="relative grid place-items-center">
        <Smartphone className="size-4" strokeWidth={1.8} />
        <span
          className={cn(
            'absolute -bottom-1 -right-1.5 grid size-[11px] place-items-center rounded-full bg-taskbar ring-1',
            !active
              ? 'text-muted-foreground ring-border'
              : active.status === 'reconnecting' || active.status === 'weak'
              ? 'text-warning ring-warning/45'
              : wireless
              ? 'text-status-active ring-status-active/45'
              : 'text-primary ring-primary/45'
          )}
        >
          <LinkIcon className={cn('size-[8px]', busy && 'animate-spin')} strokeWidth={2.6} />
        </span>
      </span>
      <span className="hidden min-w-0 flex-col items-start leading-none lg:flex">
        <span className="max-w-[64px] truncate text-[10px] font-semibold">
          {active ? active.name : '—'}
        </span>
        <span
          className={cn(
            'mt-0.5 text-[10px] font-semibold uppercase tracking-wide',
            !active ? 'text-muted-foreground' : wireless ? 'text-status-active' : 'text-muted-foreground'
          )}
        >
          {active ? linkLabel(active.activeLink?.transport) : t('taskbar.yok')}
        </span>
      </span>
    </button>
  );
}

/** `onBack`: inside the tray panel this header is the screen's back bar (one header, not two). */
export const DeviceCenter = forwardRef(function DeviceCenter({ onBack, ...motionProps }, ref) {
  const embedded = useContext(EmbeddedPanel);
  useWatchKnownDevices();
  const devices = useDevices();
  const [page, setPage] = useState(null);           // null | 'ways' | 'readings'
  const { active } = devices;
  // The phone these pages are about went away.
  const view = active ? page : null;
  useEffect(() => {
    if (!view) return undefined;
    return pushEscapeHandler(() => setPage(null));
  }, [view]);

  return (
    <DeviceInteractionProvider groups={devices.all} active={active}>
      <motion.section
        ref={ref} {...motionProps}
        transition={{ duration: 0.16, ease: EASE }}
        aria-label={t('taskbar.cihaz_merkezi')}
        data-taskbar-portal="true"
        data-taskbar-panel={embedded ? undefined : ''}
        style={{ zIndex: Z_INDEX.flyout }}
        className={embedded
          ? 'h-full w-full'
          : cn('absolute bottom-[calc(100%+16px)] right-4 z-flyout overflow-hidden rounded-2xl border border-taskbar-border text-popover-foreground shadow-2xl frost', PANEL_SIZE)}
      >
        <MorphStage
          className="h-full"
          radius={embedded ? 0 : 16}
          surface={embedded ? 'bg-background' : 'bg-popover'}
          view={view}
          base={<Home devices={devices} onBack={onBack} onPage={setPage} />}
        >
          {(name) => (
            <div className="flex h-full flex-col px-3 pb-3">
              <div className="-mx-3 shrink-0"><SubBar title={name === 'ways' ? t('devices.way_title') : t('panel.readings')} onBack={() => setPage(null)} /></div>
              {active && (name === 'ways' ? <WaysPage group={active} /> : <ReadingsPage group={active} />)}
            </div>
          )}
        </MorphStage>
      </motion.section>
    </DeviceInteractionProvider>
  );
});

/** The first page never scrolls: the phone's card takes what the list of other phones leaves. */
function Home({ devices, onBack, onPage }) {
  const embedded = useContext(EmbeddedPanel);
  const openConnectDialog = useDeviceHubStore((s) => s.openConnectDialog);
  const fetchKnown = useDeviceHubStore((s) => s.fetchKnown);
  const [scanning, setScanning] = useState(false);
  const { active, nearby, saved, session } = devices;
  const paused = Boolean(session?.autoConnectPaused);

  const rescan = async () => {
    if (scanning) return;
    setScanning(true);
    const started = Date.now();
    try {
      await Promise.all([fetchKnown(), syncDeviceState(), useSystemStore.getState().fetchBatteryInfo()]);
    } finally {
      // En az bir dönüş: anında biten tazeleme "bir şey oldu mu?" sorusu bırakmasın.
      setTimeout(() => setScanning(false), Math.max(0, 450 - (Date.now() - started)));
    }
  };
  const scan = (
    <IconButton label={t('taskbar.cihazlari_yeniden_tara')} tooltipPosition="bottom" tooltipAlign="end" onClick={rescan}>
      <RotateCw className={cn(scanning && 'animate-spin')} />
    </IconButton>
  );

  return (
    <div className="flex h-full flex-col gap-2 px-3 pb-3">
      {onBack
        ? <div className="-mx-3 -mb-1 shrink-0"><SubBar title={t('taskbar.cihaz_merkezi_2')} onBack={onBack} action={scan} /></div>
        : (
          <header className="mt-3 flex h-8 shrink-0 items-center gap-2 pl-1">
            <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{t('taskbar.cihaz_merkezi_2')}</h2>
            {scan}
          </header>
        )}
      <div data-morph-fade={embedded ? '' : undefined} className="flex min-h-0 flex-1 flex-col gap-2">
        {active
          ? <ActiveDevice group={active} onPage={onPage} />
          : <NoDevice paused={paused} onConnect={() => openConnectDialog(paused ? 'disconnected' : 'add')} />}
        {!active && <RemoteStillOn />}
        {nearby.length + saved.length > 0 && (
          <div className={cn(TILE, 'dex-scroll max-h-[172px] shrink-0 overflow-y-auto overflow-x-hidden p-1.5')}>
            <DeviceSection title={t('devices.section_nearby')} groups={nearby} />
            <DeviceSection title={t('taskbar.kayitli_cihazlar')} groups={saved} />
          </div>
        )}
        {active && <GroupConfirm group={active} />}
        <div className={cn('grid shrink-0 gap-2', active && 'grid-cols-2')}>
          {active && <DisconnectButton group={active} />}
          <button type="button" onClick={() => openConnectDialog('add')} className={cn(PRESS, 'flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold shadow-xs hover:bg-accent/50')}>
            <Plus className="size-4 shrink-0" /> <span className="truncate">{t('devices.add_new_device')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function DisconnectButton({ group }) {
  const ui = useDeviceInteractions();
  const busy = useDeviceHubStore((s) => s.busy);
  const working = busy?.key === group.key && busy.action === 'disconnect';
  return (
    <button
      type="button"
      disabled={Boolean(busy)}
      onClick={() => ui.perform('disconnect', group)}
      className={cn(PRESS, 'flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold shadow-xs transition-[background-color,color,transform] hover:bg-destructive/[0.07] hover:text-destructive disabled:cursor-default disabled:opacity-60')}
    >
      {working ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Unplug className="size-4 shrink-0" />}
      <span className="truncate">{t('taskbar.baglantiyi_kes')}</span>
    </button>
  );
}

/** The phone itself, in its own proportions, filled from below as far as its battery is. */
function PhoneDrawing({ level = null, working = false, faded = false }) {
  const width = useSystemStore((s) => s.deviceProfile?.phone_width);
  const height = useSystemStore((s) => s.deviceProfile?.phone_height);
  return (
    <span
      aria-hidden="true"
      style={{ aspectRatio: width && height ? `${width} / ${height}` : '9 / 20' }}
      className={cn('relative block h-full max-h-[270px] shrink-0 overflow-hidden rounded-[14px] border-2 bg-muted', faded ? 'border-dashed border-border' : 'border-foreground/80', working && 'animate-pulse')}
    >
      {level != null && (
        <motion.span className={cn('absolute inset-0', level < 10 ? 'bg-destructive' : level < 20 ? 'bg-warning' : 'bg-primary')} initial={{ y: '100%' }} animate={{ y: `${100 - level}%` }} transition={{ type: 'spring', stiffness: 120, damping: 22 }} />
      )}
      <span className={cn('absolute left-1/2 top-1.5 size-1.5 -translate-x-1/2 rounded-full', level != null && level > 94 ? 'bg-primary-foreground' : 'bg-foreground/70')} />
      {level != null && <span className={cn('absolute inset-x-0 bottom-2 text-center text-[13px] font-semibold tabular-nums', level > 16 ? 'text-primary-foreground' : 'text-foreground')}>%{level}</span>}
    </span>
  );
}

/** No phone is open in windows here, but its app controls this PC all the same: "not connected" alone would be wrong. */
function RemoteStillOn() {
  const phones = useCompanionStore((s) => s.status?.phones);
  const cut = useCompanionStore((s) => s.cut);
  const [cutting, setCutting] = useState(null);
  return (phones ?? []).filter((phone) => phone.connected && phone.control).map((phone) => (
    <section key={phone.phone} aria-label={t('devices.remote_on')} className={cn(TILE, 'flex shrink-0 items-center gap-3 p-3')}>
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><MousePointerClick className="size-[18px]" strokeWidth={1.8} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold leading-4">{t('devices.remote_on')}</span>
        <span className="mt-0.5 block text-[11px] leading-[15px] text-muted-foreground">{t('devices.remote_on_body', { name: phone.name || phone.model })}</span>
      </span>
      <button
        type="button"
        disabled={cutting === phone.phone}
        onClick={async () => { setCutting(phone.phone); try { await cut(phone.phone); } finally { setCutting(null); } }}
        className={cn(PRESS, 'h-8 shrink-0 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold hover:bg-destructive/[0.07] hover:text-destructive disabled:opacity-60')}
      >
        {t('devices.remote_cut')}
      </button>
    </section>
  ));
}

function NoDevice({ paused, onConnect }) {
  return (
    <section className={cn(TILE, 'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-5 text-center')}>
      <span className="block h-28 min-h-0 shrink"><PhoneDrawing faded /></span>
      <span className="text-[15px] font-semibold tracking-[-0.01em]">{t('common.cihaz_bagli_degil')}</span>
      <p className="max-w-[270px] text-[12px] leading-[18px] text-muted-foreground">{paused ? t('devices.paused_body') : t('taskbar.telefonu_usb_ile_takin_veya_kablosuz')}</p>
      <button type="button" onClick={onConnect} className={cn(PRESS, 'flex h-10 items-center gap-1.5 rounded-full bg-primary px-5 text-[12.5px] font-semibold text-primary-foreground')}>
        <Plus className="size-4" /> {t('devices.connect_device')}
      </button>
    </section>
  );
}

/** What the bound phone's link is doing, read once for the card and its two pages. */
function useActiveLink(group) {
  const busy = useDeviceHubStore((s) => s.busy);
  const port = useDeviceHubStore((s) => s.port);
  const companion = useCompanionStore((s) => s.status);
  const choices = linkChoices(group);
  const working = busy?.key === group.key ? busy.action : null;
  // The link being switched to: this panel's own action, or one the backend reports under way (started elsewhere).
  const pendingLink = working === 'switch-usb' ? LINK_USB : working === 'switch-wifi' || working === 'switch-app' ? LINK_WIFI
    : group.status === 'switching' ? (choices.current === LINK_USB ? LINK_WIFI : LINK_USB) : null;
  const switching = group.status === 'switching' || group.status === 'binding' || Boolean(pendingLink);
  const onUsb = choices.current === LINK_USB;
  const byApp = Boolean(appLine(group, companion));
  if (byApp && onUsb) {                                 // Wi-Fi then means the app's encrypted line, also after the cable has gone
    const { reason } = choices[LINK_WIFI];
    choices[LINK_WIFI] = { ...choices[LINK_WIFI], opens5555: false, available: reason !== 'busy', reason: reason === 'busy' ? reason : null };
  }
  // Canlı ölçümler yalnız bu panel açıkken ve cihaz gerçekten bağlıyken sorgulanır (media/telemetry.js). Hat değişirken (Wi-Fi ⇄ USB)
  // aynı telefon hâlâ bağlıdır: son ölçümler kalır.
  const connected = group.status === 'connected' || group.status === 'weak' || switching;
  return { busy, port, companion, choices, working, pendingLink, switching, onUsb, byApp, connected, way: wayOf(group.activeLink, port) };
}

function ActiveDevice({ group, onPage }) {
  const ui = useDeviceInteractions();
  const note = useDeviceHubStore((s) => s.notes[group.key]);
  const setPort = useDeviceHubStore((s) => s.setPort);
  const switchLink = useDeviceHubStore((s) => s.switchLink);
  const battery = useSystemStore((s) => s.batteryInfo?.level ?? null);
  const { port, choices, working, pendingLink, switching, onUsb, byApp, connected, way } = useActiveLink(group);
  const status = statusLine(group);
  const handlers = ui.menuHandlers(group);

  let footnote;
  if (switching) footnote = pendingLink === LINK_USB || (!pendingLink && !onUsb) ? t('devices.foot_switching_usb') : t('devices.foot_switching_wifi');
  else if (group.status === 'reconnecting') footnote = t('devices.foot_reconnecting');
  else if (onUsb && byApp) footnote = t('devices.foot_usb_app');
  else if (onUsb) footnote = group.wifiLink?.state === 'device' ? t('devices.foot_usb_wifi_ready') : t('devices.foot_usb');
  else if (suggestsUsb(group)) footnote = t('devices.foot_wifi_usb_ready');
  else footnote = t('devices.foot_wifi');

  return (
    <section aria-label={t('devices.active_device', { name: group.name })} className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        tabIndex={0}
        role="group"
        aria-label={`${group.name} — ${status.text}`}
        onContextMenu={handlers.onContextMenu}
        onKeyDown={handlers.onKeyDown}
        className={cn(TILE, 'relative flex min-h-[112px] flex-1 items-center gap-4 overflow-hidden p-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/70')}
      >
        <ProgressStrip active={switching || group.status === 'reconnecting'} className="absolute inset-x-0 top-0 rounded-none" />
        <PhoneDrawing level={connected ? battery : null} working={switching} />
        <div className="min-w-0 flex-1">
          <DeviceName group={group} className="block text-[18px] leading-6 tracking-[-0.02em]" fieldClassName="mb-0.5 text-[12.5px]" />
          <span className={cn('mt-0.5 block text-[12px] font-semibold leading-4', TONE_TEXT[status.tone])}>
            {working ? BUSY_TEXT[working]?.() || status.text : status.text}
          </span>
          <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">{way === WAY_APP ? t('devices.way_app_desc') : group.activeLink?.serial}</span>
          <p className={cn('mt-2 line-clamp-3 text-[11px] leading-[15px]', suggestsUsb(group) && !switching ? 'text-foreground' : 'text-muted-foreground')}>{footnote}</p>
          {onUsb && !byApp && !switching && group.wifiLink?.state !== 'device' && <PortChip port={port} onChange={setPort} />}
        </div>
        <span className="absolute right-2 top-2"><MoreButton group={group} /></span>
      </div>
      <LinkSwitcher className="shrink-0" choices={choices} pending={pendingLink} onPick={(link) => switchLink(group, link)} />
      <InlineNote note={note} />
      <div className={cn('grid h-[50px] shrink-0 gap-2', !onUsb && 'grid-cols-2')}>
        {!onUsb && (
          <GoTile
            morph="ways"
            title={t('devices.way_title')}
            value={way ? WAY_TEXT[way]()[0] : '—'}
            lead={way === WAY_PLAIN ? <LockKeyholeOpen className="size-5 text-warning" strokeWidth={1.8} /> : <LockKeyhole className="size-5" strokeWidth={1.8} />}
            onClick={() => onPage('ways')}
          />
        )}
        <ReadingsTile connected={connected} onOpen={() => onPage('readings')} />
      </div>
    </section>
  );
}

/** Telemetry runs while this panel is open, not only on its page: the tile says two of the figures. */
function useLive(connected) {
  useEffect(() => (connected ? startTelemetry() : undefined), [connected]);
  const telemetry = useTelemetry();
  return connected ? telemetry : null;
}

function ReadingsTile({ connected, onOpen }) {
  const live = useLive(connected);
  const streams = streamSummary(live);
  const parts = [live?.device?.adb_rtt_ms != null && `${live.device.adb_rtt_ms} ms`, streams && `${streams.fps} fps`].filter(Boolean);
  return <GoTile morph="readings" title={t('panel.readings')} value={parts.join(' · ') || '—'} lead={<Activity className="size-5" strokeWidth={1.8} />} onClick={onOpen} />;
}

function WaysPage({ group }) {
  const switchWay = useDeviceHubStore((s) => s.switchWay);
  const note = useDeviceHubStore((s) => s.notes[group.key]);
  const { port, companion, working } = useActiveLink(group);
  return (
    <div data-morph-fade className="dex-scroll min-h-0 flex-1 overflow-y-auto pt-1">
      <WayList className="h-[calc(100%-4px)]" rowClass="max-h-[168px] min-h-[72px] flex-1" ways={wifiWays(group, companion, port)} pending={working === 'switch-app' ? WAY_APP : null} onPick={(next) => switchWay(group, next)} />
      <InlineNote note={note} />
    </div>
  );
}

function ReadingsPage({ group }) {
  const { connected } = useActiveLink(group);
  const live = useLive(connected);
  const streams = streamSummary(live);
  const cpuGroups = appsByLocus(live);
  const systemCpu = systemCpuResidual(live);
  const batteryInfo = useSystemStore((s) => s.batteryInfo);
  const thermalLevel = useSystemStore((s) => s.thermalLevel);
  const cores = live?.device?.cores;
  const facts = [
    [Zap, t('taskbar.adb_gecikmesi'), live?.device?.adb_rtt_ms != null ? `${live.device.adb_rtt_ms} ms` : '—', t('taskbar.bilgisayar_telefon_adb_hattinin_gidis')],
    [Gauge, t('taskbar.kare_hizi'), streams ? `${streams.fps} fps` : '—', t('taskbar.pencere_akislarinin_en_yuksek_kare')],
    [Activity, t('taskbar.bant_genisligi'), streams ? `${streams.mbps} Mbps` : '—', t('taskbar.tum_pencere_akislarinin_toplam_video')],
    [Thermometer, t('common.sicaklik'), formatTemperature(connected ? batteryTemperatureC(batteryInfo) : null),
      t('taskbar.pil_sicakligi_android_isil_durumu', { value: THERMAL_LABEL[thermalLevel] || thermalLevel }), thermalTone(thermalLevel)],
  ];
  return (
    <div data-morph-fade className="flex min-h-0 flex-1 flex-col gap-2 pt-1">
      <div className="grid shrink-0 grid-cols-2 gap-2">
        {facts.map(([icon, label, value, title, tone]) => <Fact key={label} icon={icon} label={label} value={value} title={title} tone={tone} />)}
      </div>
      <section aria-label={t('taskbar.islemci_dagilimi')} className={cn(TILE, 'flex min-h-0 flex-1 flex-col p-3')}>
        <header className="flex shrink-0 items-baseline justify-between gap-2 pb-1.5">
          <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold"><Cpu className="size-4 text-muted-foreground" strokeWidth={1.8} />{t('taskbar.telefon_cpu')}</h3>
          <span className="text-[17px] font-semibold leading-5 tracking-[-0.02em] tabular-nums" title={cores ? t('taskbar.cores_cekirdek', { cores }) : undefined}>{formatPercent(live?.device?.cpu_pct)}</span>
        </header>
        <div aria-label={t('taskbar.uygulama_cpu_kullanimi')} className="dex-scroll min-h-0 flex-1 overflow-y-auto">
          {cpuGroups.map((cpuGroup) => (
            <div key={cpuGroup.locus} className="mb-1.5">
              <p className="mb-0.5 text-[11px] font-semibold text-muted-foreground">{LOCUS_LABEL[cpuGroup.locus] || cpuGroup.locus}</p>
              {cpuGroup.apps.map((app) => <AppCpuRow key={app.package} app={app} cores={cores} />)}
            </div>
          ))}
          {systemCpu != null && systemCpu > 0 && (
            <CpuRow name={t('taskbar.sistem_ekran_yansitma')} pct={systemCpu} title={t('taskbar.surfaceflinger_ekran_birlestirici_ses')} />
          )}
        </div>
        <p className="shrink-0 pt-1.5 text-[11px] leading-[15px] text-muted-foreground">{t('taskbar.pay_telefonun_tum_cekirdeklerinin')}</p>
      </section>
    </div>
  );
}

function CpuRow({ icon, name, pct, title }) {
  return (
    <div className="flex h-7 items-center gap-2" title={title}>
      {icon}
      <span className="min-w-0 flex-1 truncate text-[12px]">{name}</span>
      <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className="block h-full w-full origin-left rounded-full bg-primary transition-transform duration-300" style={{ transform: `scaleX(${pct == null ? 0 : Math.min(100, Math.max(pct, pct > 0 ? 2 : 0)) / 100})` }} />
      </span>
      <span className="w-12 shrink-0 text-right text-[12px] font-semibold tabular-nums">{formatPercent(pct)}</span>
    </div>
  );
}

function AppCpuRow({ app, cores }) {
  const detail = [app.package, app.processes ? t('taskbar.processes_surec', { processes: app.processes }) : '', formatCores(app.cpu_pct, cores)].filter(Boolean);
  return <CpuRow icon={<AppIcon pkg={app.package} size={18} />} name={resolveAppDisplayName(app.package)} pct={app.cpu_pct} title={detail.join(' · ')} />;
}
