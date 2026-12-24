// The Phone tab: Wi-Fi and Bluetooth as a phone's control centre draws them (a round switch, the name of what is connected),
// six round controls, the phone's media volume, what is playing, where you were, two
// shortcuts. It never scrolls: "jump back in" takes two rows when nothing plays, so no hole is left either way.
import { useShallow } from 'zustand/react/shallow';
import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { BatteryCharging, ChevronRight, FolderClosed, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { useConnectivityStore } from '../../state/connectivityStore.js';
import { BluetoothGlyph, DataGlyph, MixerGlyph, ScreenGlyph, SoundGlyph, TorchGlyph, WifiGlyph } from '../../ui/icons/StateGlyphs.jsx';
import { useSystemStore } from '../../state/systemStore.js';
import { batteryTemperatureC, formatTemperature } from '../../state/deviceThermal.js';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { useWindowStore } from '../../window/windowStore.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { useLaunchStore } from '../../links/launches.js';
import { MediaWidget } from '../../taskbar/MediaWidget.jsx';
import { MixerRow } from '../../taskbar/MixerRow.jsx';
import { FILES_PACKAGE } from '../../window/filesWindow.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { continueItems } from '../flyoutModel.js';
import { useApps } from '../useApps.js';
import ContinueGrid from '../ContinueGrid.jsx';
import { openFromPanel } from '../openFromPanel.js';
import ClipboardRow from '../../clipboard/ClipboardRow.jsx';
import { Travel } from '../../ui/travel.jsx';
import { CARD } from '../parts.jsx';

const MEDIA_STREAM = 3;
const ROW = 5;

export default function PhonePane() {
  const media = useMediaDeck();
  const opening = useFlyoutStore((s) => s.opening);
  // What room is left is shared out evenly between the rows (never one hole above or below 'jump back in').
  return (
    <div className="flex h-full flex-col justify-between gap-2 p-3 pt-2">
      <PhoneControls play={opening} onView={(name) => useFlyoutStore.getState().setView(name)} />
      <MediaVolume />
      {media.active && (
        <MediaWidget
          wide
          media={media.active}
          playing={media.playing}
          count={media.sessions.length}
          onOpen={() => useFlyoutStore.getState().setView('media')}
          onToggle={media.toggle}
          onStep={media.step}
          onSeek={(percent) => media.seek(media.active.id, percent)}
        />
      )}
      <Continue rows={media.active ? 1 : 2} />
      <div className="flex shrink-0 flex-col gap-2">
        <ClipboardRow className="h-10 rounded-full bg-card pl-3.5 pr-[3px] shadow-xs" />
        <div className="grid grid-cols-2 gap-2">
          <Shortcut icon={FolderClosed} label={t('common.dosyalar')} onClick={() => openFromPanel({ package: FILES_PACKAGE })} />
          <Shortcut
            icon={Smartphone}
            label={t('flyout.telefon_ekrani')}
            onClick={() => openFromPanel({ package: 'com.opendex.screen_mirror', display_name: t('common.telefon_ekranini_yansit') })}
          />
        </div>
      </div>
    </div>
  );
}

/** The phone's media volume, the same line as a window's sound. */
export function MediaVolume() {
  const volume = useSystemStore((s) => s.volumeStreams.find((v) => v.id === MEDIA_STREAM));
  if (!volume) return null;
  return (
    <div className={cn(CARD, 'flex h-12 shrink-0 items-center rounded-full p-[3px]')}>
      <MixerRow
        pill
        icon={volume.current === 0 ? VolumeX : Volume2}
        label={t('taskbar.medya_sesi')}
        value={volume.current}
        max={volume.max}
        onChange={(value) => useSystemStore.getState().setStreamVolumeLevel(MEDIA_STREAM, value)}
        className="w-full gap-1 border-b-0 py-0"
      />
    </div>
  );
}

function Continue({ rows }) {
  const apps = useApps();
  const windows = useWindowStore((s) => s.windows);
  const { usage, favorites, hidden } = useLauncherStore(useShallow((s) => ({ usage: s.usage, favorites: s.favorites, hidden: s.hidden })));
  // Apps waiting for the phone are announced above the tabs and need that room.
  const crowded = useLaunchStore((s) => s.waiting.length > 0 || Boolean(s.send));
  const items = continueItems({ windows, apps, usage, favorites, hidden, limit: rows * ROW });
  if (crowded || !items.length) return null;
  return (
    <section aria-label={t('flyout.devam_et')} className="shrink-0">
      <h2 className="px-1 pb-1 text-[12px] font-semibold tracking-[-0.01em] text-foreground">{t('flyout.devam_et')}</h2>
      <ContinueGrid items={items} />
    </section>
  );
}

const onOff = (value) => (value === true ? t('common.acik_2') : value === false ? t('common.kapali_2') : t('taskbar.bilinmiyor'));

/** Wi-Fi and Bluetooth: the round button switches, the rest of the pill says what is connected and opens the page. */
function Radio({ id, title, status, on, onToggle, onDetail, children }) {
  return (
    <div className="flex h-12 min-w-0 items-center gap-2 rounded-full border border-border/70 bg-card pl-[3px] shadow-xs">
      <button
        type="button"
        aria-label={`${title} · ${onOff(on)}`}
        aria-pressed={on === null ? undefined : on}
        onClick={onToggle}
        className="relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-90"
      >
        <span aria-hidden="true" className={cn('absolute inset-0 rounded-full transition-colors duration-150', on ? 'bg-primary' : 'bg-muted')} />
        <span className={cn('relative transition-colors duration-200', on ? 'text-primary-foreground' : 'text-muted-foreground')}>{children}</span>
      </button>
      <button
        type="button"
        aria-label={`${title}: ${t('flyout.ayrinti')}`}
        onClick={onDetail}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-r-full pr-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-semibold leading-[15px]"><Travel id={id}>{title}</Travel></span>
          <span className="block truncate text-[11px] leading-[14px] text-muted-foreground" title={status}>{status}</span>
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70" />
      </button>
    </div>
  );
}

/** A round control with its name under it. `on`: true | false | null (not a switch). `tone`: a warning fill. */
function Round({ label, state, name, on, tone, onClick, disabled, children }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <button
        type="button"
        aria-label={`${label} · ${state}`}
        aria-pressed={on === null || on === undefined ? undefined : on}
        disabled={disabled}
        onClick={onClick}
        className="group relative grid size-12 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-90 disabled:cursor-default disabled:opacity-40"
      >
        <span aria-hidden="true" className={cn('absolute inset-0 rounded-full border shadow-xs transition-colors duration-150', on ? 'border-transparent bg-primary' : 'border-border/70 bg-card group-hover:bg-accent', tone)} />
        <span className={cn('relative grid place-items-center transition-colors duration-200', on && 'text-primary-foreground', tone)}>{children}</span>
      </button>
      <span aria-hidden="true" className="w-full truncate text-center text-[11px] font-semibold leading-[13px] text-muted-foreground">{name}</span>
    </div>
  );
}

function loadRadios() {
  const store = useConnectivityStore.getState();
  store.loadWifi();
  store.loadBt();
}

/** Wi-Fi and Bluetooth pills and six round controls: the phone's control centre, shared by the tray panel and the taskbar's
 *  quick control centre. `play`: a new value replays the icons of what is on (each opening of the panel). `onView(name)`:
 *  open one of the pages (wifi, bluetooth, battery, mixer). `onRadio(key)`: the host's own Wi-Fi / Bluetooth switch. */
export function PhoneControls({ play = 0, onView, onRadio }) {
  const states = useSystemStore((s) => s.hardwareStates);
  const pending = useSystemStore((s) => s.displayPowerPending);
  const battery = useSystemStore((s) => s.batteryInfo);
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const wifiInfo = useConnectivityStore((s) => s.wifi);
  const btInfo = useConnectivityStore((s) => s.bt);
  const opening = play;
  const system = useSystemStore.getState();
  const view = (name) => () => onView?.(name);
  // The names under Wi-Fi and Bluetooth are read when the panel opens, and again after a switch (the radio needs a moment).
  useEffect(() => {
    if (connected) loadRadios();
  }, [connected, opening]);
  const radio = (key) => () => {
    if (onRadio) onRadio(key);
    else system.toggleHardwareState(key);
    setTimeout(loadRadios, 1500);
  };

  const wifi = states.wifi ?? null;        // null: not known yet
  const bluetooth = states.bluetooth ?? null;
  const data = Boolean(states.mobile_data);
  const mute = Boolean(states.mute);
  const torch = Boolean(states.torch);
  const screen = states.screen_on;
  const linked = bluetooth && btInfo?.ok ? (btInfo.devices || []).filter((d) => d.connected === true) : [];
  const linkedName = linked.length ? `${linked[0].name || t('taskbar.adsiz_cihaz')}${linked.length > 1 ? ` +${linked.length - 1}` : ''}` : null;
  const network = wifi && wifiInfo?.connected ? wifiInfo.ssid : null;
  const level = battery?.level ?? null;
  const temperature = formatTemperature(batteryTemperatureC(battery));
  const low = level != null && level < 10 ? 'bg-destructive text-destructive-foreground' : level != null && level < 20 ? 'bg-warning text-warning-foreground' : undefined;

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Radio id="wifi" title={t('flyout.wifi')} status={network ?? onOff(wifi)} on={wifi} onToggle={radio('wifi')} onDetail={view('wifi')}>
          <WifiGlyph on={wifi === true} play={opening} />
        </Radio>
        <Radio id="bluetooth" title={t('flyout.bluetooth')} status={linkedName ?? onOff(bluetooth)} on={bluetooth} onToggle={radio('bluetooth')} onDetail={view('bluetooth')}>
          <BluetoothGlyph on={bluetooth === true} connected={linked.length > 0} play={opening} />
        </Radio>
      </div>
      <div className="grid grid-cols-6">
        <Round label={t('flyout.mobil_veri')} name={t('flyout.mobil_veri')} state={onOff(data)} on={data} onClick={() => system.toggleHardwareState('mobile_data')}>
          <DataGlyph on={data} play={opening} />
        </Round>
        <Round label={t('flyout.sessiz')} name={t('flyout.sessiz')} state={onOff(mute)} on={mute} onClick={() => system.toggleHardwareState('mute')}>
          <SoundGlyph muted={mute} play={opening} />
        </Round>
        <Round label={t('flyout.fener')} name={t('flyout.fener')} state={onOff(torch)} on={torch} onClick={() => system.toggleHardwareState('torch')}>
          <TorchGlyph on={torch} play={opening} />
        </Round>
        {/* A tap only ever turns the panel on when it is KNOWN to be dark (never guessed). */}
        <Round
          label={t('flyout.telefon_ekranini_kapat')}
          name={t('flyout.ekran')}
          state={screen === false ? t('common.acik_2') : onOff(screen === true ? false : null)}
          on={screen === false}
          disabled={pending}
          onClick={() => system.setDisplayPowerState(screen === false)}
        >
          <ScreenGlyph off={screen === false} play={opening} />
        </Round>
        <Round
          label={t('common.pil')}
          name={temperature !== '—' ? temperature : t('common.pil')}
          state={level == null ? t('taskbar.telefon_pili_okunamiyor') : `%${level} · ${battery.is_charging ? t('common.sarj_oluyor') : t('taskbar.pilde')}`}
          on={null}
          tone={low}
          onClick={view('battery')}
        >
          {/* The figure travels to the battery page's big one. */}
          <span className="flex flex-col items-center">
            {/* The bolt breathes while the phone charges. */}
            {battery?.is_charging && (
              <motion.span className="flex" animate={{ opacity: [1, 0.35, 1], y: [0, -1, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}>
                <BatteryCharging className="size-3.5" strokeWidth={2} />
              </motion.span>
            )}
            <span className="text-[13px] font-semibold leading-none tabular-nums"><Travel id="battery">{level == null ? '—' : `%${level}`}</Travel></span>
          </span>
        </Round>
        <Round label={t('flyout.mikser')} name={t('flyout.mikser')} state={t('flyout.ayrinti')} on={null} onClick={view('mixer')}>
          <MixerGlyph play={opening} />
        </Round>
      </div>
    </div>
  );
}

function Shortcut({ icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex h-10 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold shadow-xs outline-none transition-[background-color,transform] duration-150 hover:bg-accent/50 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="size-4 shrink-0 transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-110" strokeWidth={1.75} />
      <span className="truncate">{label}</span>
    </button>
  );
}
