// The Phone tab: how is the phone, its switches (icons only, with one live line naming the pointed one), what is playing,
// two shortcuts. It never scrolls.
import React, { useEffect, useRef, useState } from 'react';
import { BatteryCharging, Bluetooth, ChevronRight, ArrowUpDown, Flashlight, FolderClosed, MonitorOff, SlidersHorizontal, Smartphone, Volume2, VolumeX, Wifi } from 'lucide-react';
import { useSystemStore } from '../../state/systemStore.js';
import { batteryTemperatureC, formatTemperature } from '../../state/deviceThermal.js';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { MediaWidget } from '../../taskbar/MediaWidget.jsx';
import { MixerRow } from '../../taskbar/MixerRow.jsx';
import { FILES_PACKAGE } from '../../window/filesWindow.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { openFromPanel } from '../openFromPanel.js';
import ClipboardRow from '../../clipboard/ClipboardRow.jsx';

const MEDIA_STREAM = 3;
const HOVER_MS = 120;

export default function PhonePane() {
  const media = useMediaDeck();
  // Each opening starts the switches fresh: a hidden panel never gets the "pointer left" that would close their balloon.
  const opening = useFlyoutStore((s) => s.opening);
  return (
    <div className="flex h-full flex-col gap-2.5 p-3">
      <StatusCard />
      <Switches key={opening} />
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
      <div className="mt-auto flex flex-col gap-2">
        <ClipboardRow />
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

function StatusCard() {
  const battery = useSystemStore((s) => s.batteryInfo);
  const level = battery?.level ?? null;
  const filled = level == null ? 0 : Math.round(level / 10);
  const tone = level != null && level < 10 ? 'bg-destructive' : level != null && level < 20 ? 'bg-warning' : 'bg-foreground';
  return (
    <button
      type="button"
      onClick={() => useFlyoutStore.getState().setView('battery')}
      className="w-full cursor-pointer rounded-md border border-border/70 bg-muted/50 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex items-baseline justify-between">
        <span className="text-[22px] font-semibold tabular-nums leading-7">{level == null ? '—' : `%${level}`}</span>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          {battery?.is_charging && <BatteryCharging className="size-3.5" />}
          {battery ? (battery.is_charging ? t('common.sarj_oluyor') : t('taskbar.pilde')) : t('taskbar.telefon_pili_okunamiyor')}
          <ChevronRight className="size-3.5" />
        </span>
      </span>
      <span className="mt-1.5 grid grid-cols-10 gap-0.5" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => <span key={i} className={cn('h-1.5 rounded-[2px]', i < filled ? tone : 'bg-border')} />)}
      </span>
      <span className="mt-1.5 block text-[11px] text-muted-foreground">{formatTemperature(batteryTemperatureC(battery))}</span>
    </button>
  );
}

/** One round switch. `on`: true | false | null (the phone has not said). */
function Toggle({ icon: Icon, label, state, on, onClick, onDetail, onHover, disabled, ...props }) {
  const hover = () => onHover({ label, state });
  return (
    <div className="relative flex justify-center">
      <button
        type="button"
        aria-label={`${label} · ${state}`}
        aria-pressed={on === null || on === undefined ? undefined : on}
        disabled={disabled}
        onClick={() => { onClick(); hover(); }}
        onContextMenu={(e) => { if (!onDetail) return; e.preventDefault(); onDetail(); }}
        onPointerEnter={hover}
        onFocus={hover}
        className={cn(
          'flex size-11 cursor-pointer items-center justify-center rounded-full outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-95 disabled:cursor-default disabled:opacity-40',
          on ? 'bg-primary text-primary-foreground' : 'bg-accent text-foreground hover:bg-accent/70',
        )}
        {...props}
      >
        <Icon className="size-[18px]" strokeWidth={1.75} />
      </button>
      {onDetail && (
        <button
          type="button"
          aria-label={`${label}: ${t('flyout.ayrinti')}`}
          onClick={onDetail}
          className="absolute bottom-0 right-1 flex size-4 cursor-pointer items-center justify-center rounded-full border border-border bg-popover text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className="size-3" />
        </button>
      )}
    </div>
  );
}

function Switches() {
  const states = useSystemStore((s) => s.hardwareStates);
  const volume = useSystemStore((s) => s.volumeStreams.find((v) => v.id === MEDIA_STREAM));
  const pending = useSystemStore((s) => s.displayPowerPending);
  const [pointed, setPointed] = useState(null);
  const [balloon, setBalloon] = useState(false);
  const timer = useRef(null);
  const volumeWrap = useRef(null);
  const system = useSystemStore.getState();
  const view = (name) => () => useFlyoutStore.getState().setView(name);
  const word = (value) => (value === true ? t('common.acik_2') : value === false ? t('common.kapali_2') : t('taskbar.bilinmiyor'));

  const openSoon = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setBalloon(true), HOVER_MS); };
  const closeSoon = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setBalloon(false), HOVER_MS * 2); };
  useEffect(() => () => clearTimeout(timer.current), []);
  // After a mouse drag: drop the focus ring, and close the balloon when the button was let go away from it (while the slider
  // holds the pointer no "leave" arrives).
  const dragEnded = (event) => {
    document.activeElement?.blur();
    const under = document.elementFromPoint?.(event.clientX, event.clientY);
    if (under && !volumeWrap.current?.contains(under)) closeSoon();
  };

  const level = volume?.current ?? null;
  const setVolume = (value) => system.setStreamVolumeLevel(MEDIA_STREAM, Math.max(0, Math.min(volume?.max ?? 30, value)));
  const wifi = states.wifi !== false;
  const bluetooth = states.bluetooth !== false;
  const screen = states.screen_on;

  const switches = [
    { key: 'wifi', icon: Wifi, label: t('flyout.wifi'), on: wifi, state: word(wifi), onClick: () => system.toggleHardwareState('wifi'), onDetail: view('wifi') },
    { key: 'bluetooth', icon: Bluetooth, label: t('flyout.bluetooth'), on: bluetooth, state: word(bluetooth), onClick: () => system.toggleHardwareState('bluetooth'), onDetail: view('bluetooth') },
    { key: 'data', icon: ArrowUpDown, label: t('flyout.mobil_veri'), on: Boolean(states.mobile_data), state: word(Boolean(states.mobile_data)), onClick: () => system.toggleHardwareState('mobile_data') },
    { key: 'mute', icon: VolumeX, label: t('flyout.sessiz'), on: Boolean(states.mute), state: word(Boolean(states.mute)), onClick: () => system.toggleHardwareState('mute') },
    { key: 'torch', icon: Flashlight, label: t('flyout.fener'), on: Boolean(states.torch), state: word(Boolean(states.torch)), onClick: () => system.toggleHardwareState('torch') },
    // A tap only ever turns the panel on when it is KNOWN to be dark (never guessed).
    { key: 'screen', icon: MonitorOff, label: t('flyout.telefon_ekranini_kapat'), on: screen === false, state: screen === false ? t('common.acik_2') : word(screen === true ? false : null), disabled: pending, onClick: () => system.setDisplayPowerState(screen === false) },
    { key: 'mixer', icon: SlidersHorizontal, label: t('flyout.mikser'), on: null, state: t('flyout.ayrinti'), onClick: view('mixer') },
  ];

  return (
    <div>
      <div className="grid grid-cols-4 gap-y-2" onPointerLeave={() => setPointed(null)}>
        <div ref={volumeWrap} className="relative flex justify-center" onPointerEnter={openSoon} onPointerLeave={closeSoon}>
          <Toggle
            icon={states.mute ? VolumeX : Volume2}
            label={t('flyout.ses')}
            state={level == null ? t('taskbar.bilinmiyor') : String(level)}
            on={!states.mute}
            onClick={() => system.toggleHardwareState('mute')}
            onHover={setPointed}
            onWheel={(e) => level != null && setVolume(level + (e.deltaY < 0 ? 1 : -1))}
          />
          {balloon && level != null && (
            <div onPointerUp={dragEnded} className="absolute bottom-[calc(100%+6px)] left-0 z-20 w-56 rounded-md border border-border bg-popover px-3 shadow-window">
              <MixerRow icon={Volume2} label={t('taskbar.medya_sesi')} value={level} max={volume.max} onChange={setVolume} />
            </div>
          )}
        </div>
        {switches.map(({ key, ...item }) => <Toggle key={key} {...item} onHover={setPointed} />)}
      </div>
      <p className="mt-1.5 h-4 truncate text-[11px] text-muted-foreground" aria-live="polite">
        {pointed ? `${pointed.label} · ${pointed.state}` : ''}
      </p>
    </div>
  );
}

function Shortcut({ icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-9 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border/80 px-2 text-[11.5px] font-semibold outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="truncate">{label}</span>
    </button>
  );
}
