// The phone's controls as tiles, shared by the taskbar's control centre and the tray panel's Phone tab: Wi-Fi and Bluetooth
// (the round button switches, the rest opens the page), four switches whose icons move, what is playing, the battery.
// `play`: a new value replays the icons of what is on (each opening of a panel).
import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { BatteryCharging, ChevronRight, Music4, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useConnectivityStore } from '../state/connectivityStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { batteryTemperatureC, formatTemperature } from '../state/deviceThermal.js';
import { BluetoothGlyph, DataGlyph, ScreenGlyph, SoundGlyph, TorchGlyph, WifiGlyph } from '../ui/icons/StateGlyphs.jsx';
import { MediaArt } from '../ui/media/MediaArt.jsx';
import { Equalizer } from '../ui/media/Equalizer.jsx';
import { useArtAccent } from '../ui/media/mediaAccent.js';
import { useSessionClock } from '../ui/media/useSessionClock.js';
import { InkFill, PRESS, SwitchTile, TILE } from '../ui/Bento.jsx';
import { cn, getAlbumArtUrl } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const onOff = (value) => (value === true ? t('common.acik_2') : value === false ? t('common.kapali_2') : t('taskbar.bilinmiyor'));

function loadRadios() {
  const store = useConnectivityStore.getState();
  store.loadWifi();
  store.loadBt();
}

/** One radio: ink when on. Two buttons side by side, so neither is inside the other. */
function RadioTile({ id, title, status, on, onToggle, onDetail, className, children }) {
  return (
    <div data-morph={id} className={cn(TILE, 'relative flex min-w-0 items-center gap-1 pl-2.5', className)}>
      <InkFill on={on === true} />
      <button
        type="button"
        aria-label={`${title} · ${onOff(on)}`}
        aria-pressed={on === null ? undefined : on}
        onClick={onToggle}
        className={cn('relative grid size-11 shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-90', PRESS, on ? 'bg-primary-foreground text-primary' : 'bg-muted text-muted-foreground')}
      >
        {children}
      </button>
      <button
        type="button"
        aria-label={`${title}: ${t('flyout.ayrinti')}`}
        onClick={onDetail}
        className={cn('group relative flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-[inherit] pl-1.5 pr-2.5 text-left outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring', on ? 'text-primary-foreground' : 'text-foreground')}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-[17px] tracking-[-0.01em]"><span data-fly="title">{title}</span></span>
          <span className={cn('block truncate text-[11px] leading-[14px]', on ? 'text-primary-foreground/70' : 'text-muted-foreground')} title={status}>{status}</span>
        </span>
        <ChevronRight className="size-3.5 shrink-0 opacity-60 transition-transform duration-200 group-hover:translate-x-0.5" />
      </button>
    </div>
  );
}

/** `onRadio(key)`: the host's own switch. Placed by the host: it renders two tiles, nothing around them. */
export function RadioTiles({ play = 0, onView, onRadio, className }) {
  const states = useSystemStore((s) => s.hardwareStates);
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const wifiInfo = useConnectivityStore((s) => s.wifi);
  const btInfo = useConnectivityStore((s) => s.bt);
  // The names are read when the panel opens, and again after a switch (the radio needs a moment).
  useEffect(() => {
    if (connected) loadRadios();
  }, [connected, play]);
  const toggle = (key) => () => {
    if (onRadio) onRadio(key);
    else useSystemStore.getState().toggleHardwareState(key);
    setTimeout(loadRadios, 1500);
  };
  const wifi = states.wifi ?? null;        // null: not known yet
  const bluetooth = states.bluetooth ?? null;
  const linked = bluetooth && btInfo?.ok ? (btInfo.devices || []).filter((d) => d.connected === true) : [];
  const linkedName = linked.length ? `${linked[0].name || t('taskbar.adsiz_cihaz')}${linked.length > 1 ? ` +${linked.length - 1}` : ''}` : null;
  const network = wifi && wifiInfo?.connected ? wifiInfo.ssid : null;
  return (
    <>
      <RadioTile id="wifi" title={t('flyout.wifi')} status={network ?? onOff(wifi)} on={wifi} onToggle={toggle('wifi')} onDetail={() => onView?.('wifi')} className={className}>
        <WifiGlyph on={wifi === true} play={play} />
      </RadioTile>
      <RadioTile id="bluetooth" title={t('flyout.bluetooth')} status={linkedName ?? onOff(bluetooth)} on={bluetooth} onToggle={toggle('bluetooth')} onDetail={() => onView?.('bluetooth')} className={className}>
        <BluetoothGlyph on={bluetooth === true} connected={linked.length > 0} play={play} />
      </RadioTile>
    </>
  );
}

/** Mobile data, silent, torch, the phone's screen. */
export function SwitchRow({ play = 0, className }) {
  const states = useSystemStore((s) => s.hardwareStates);
  const pending = useSystemStore((s) => s.displayPowerPending);
  const system = useSystemStore.getState();
  const flip = (key) => () => system.toggleHardwareState(key);
  const data = Boolean(states.mobile_data);
  const mute = Boolean(states.mute);
  const torch = Boolean(states.torch);
  const screen = states.screen_on;
  return (
    <div className={cn('grid shrink-0 grid-cols-4 gap-2', className)}>
      <SwitchTile label={t('flyout.mobil_veri')} state={onOff(data)} on={data} onClick={flip('mobile_data')}><DataGlyph on={data} play={play} /></SwitchTile>
      <SwitchTile label={t('flyout.sessiz')} state={onOff(mute)} on={mute} onClick={flip('mute')}><SoundGlyph muted={mute} play={play} /></SwitchTile>
      <SwitchTile label={t('flyout.fener')} state={onOff(torch)} on={torch} onClick={flip('torch')}><TorchGlyph on={torch} play={play} /></SwitchTile>
      {/* A tap only ever turns the panel on when it is KNOWN to be dark (never guessed). */}
      <SwitchTile
        label={t('flyout.telefon_ekranini_kapat')}
        name={t('flyout.ekran')}
        state={screen === false ? t('common.acik_2') : onOff(screen === true ? false : null)}
        on={screen === false}
        disabled={pending}
        onClick={() => system.setDisplayPowerState(screen === false)}
      >
        <ScreenGlyph off={screen === false} play={play} />
      </SwitchTile>
    </div>
  );
}

/** What the phone's battery is at: a pill for a panel's header, the figure and the temperature. */
export function BatteryChip({ onView, className }) {
  const battery = useSystemStore((s) => s.batteryInfo);
  const level = battery?.level ?? null;
  const temperature = formatTemperature(batteryTemperatureC(battery));
  const doing = battery?.is_charging ? t('common.sarj_oluyor') : t('taskbar.pilde');
  const tone = level != null && level < 10 ? 'bg-destructive text-destructive-foreground' : level != null && level < 20 ? 'bg-warning text-warning-foreground' : null;
  const second = temperature !== '—' ? temperature : t('common.pil');
  return (
    <button
      type="button"
      data-morph="battery"
      aria-label={`${t('common.pil')} · ${level == null ? t('taskbar.telefon_pili_okunamiyor') : `%${level} · ${doing}`}`}
      onClick={() => onView?.('battery')}
      className={cn(TILE, PRESS, 'flex min-w-0 items-center hover:bg-accent/50', 'h-8 shrink-0 gap-1.5 rounded-full px-3', tone, tone && 'border-transparent', className)}
    >
      <span className="flex items-center gap-0.5">
        {/* The bolt breathes while the phone charges. */}
        {battery?.is_charging && (
          <motion.span className="flex" animate={{ opacity: [1, 0.35, 1] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}>
            <BatteryCharging className="size-4" strokeWidth={2} />
          </motion.span>
        )}
        <span data-fly="figure" className={cn('font-semibold leading-none tracking-[-0.02em] tabular-nums', 'text-[13px]')}>{level == null ? '—' : `%${level}`}</span>
      </span>
      <span className={cn('text-[11px] leading-[13px]', !tone && 'text-muted-foreground')}>{second}</span>
    </button>
  );
}

/** What is playing, as a tile of its own: the cover, the name, three buttons that are always there. Its edge says how far. */
export function PlayingTile({ media, onOpen, compact = false, className }) {
  const now = media.active;
  const artUrl = now ? getAlbumArtUrl(now.art) : null;
  const accent = useArtAccent(artUrl);
  const clock = useSessionClock(now);
  if (!now) {
    return (
      <button type="button" data-morph="media" onClick={onOpen} className={cn(TILE, PRESS, 'flex min-w-0 flex-col items-start justify-between p-3 text-left hover:bg-accent/50', className)}>
        <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground"><Music4 className="size-5" strokeWidth={1.8} /></span>
        <span className="text-[12px] font-medium leading-4 text-muted-foreground">{t('panel.nothing_playing')}</span>
      </button>
    );
  }
  const title = now.title || t('common.muzik');
  const artist = now.artist || t('taskbar.dex_medya');
  const step = 'grid size-9 cursor-pointer place-items-center rounded-full outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.07] active:scale-90 focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div
      role="group"
      data-morph="media"
      aria-label={t('taskbar.medya_oynatici')}
      data-accent={accent ? 'on' : undefined}
      style={accent ? { '--media-accent': accent } : undefined}
      className={cn('media-scope relative flex min-w-0 flex-col overflow-hidden', compact ? 'p-2' : 'p-2.5', TILE, className)}
    >
      <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(180px_120px_at_20%_10%,var(--media-ink-soft),transparent_75%)]" />
      <button type="button" onClick={onOpen} aria-label={t('taskbar.title_artist_medya_merkezini_ac', { title, artist })} title={`${title} — ${artist}`} className="relative flex min-w-0 flex-1 cursor-pointer flex-col items-stretch rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-start justify-between">
          <span data-fly="cover" className={cn('block overflow-hidden rounded-xl leading-none', compact ? 'size-9' : 'size-11')}>
            <MediaArt src={artUrl} pkg={now.package} pending={now.artPending} paused={!media.playing} size={compact ? 36 : 44} className="rounded-xl" />
          </span>
          <span className="flex items-center gap-1 pr-0.5 pt-0.5">
            {media.playing && <Equalizer playing bars={3} className="h-2.5" />}
            {media.sessions.length > 1 && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-[18px] text-primary-foreground" title={t('taskbar.count_aktif_medya_oturumu', { count: media.sessions.length })}>{media.sessions.length}</span>}
          </span>
        </span>
        <span className="mt-1 block truncate text-[13px] font-semibold leading-[17px] tracking-[-0.01em]">{title}</span>
        <span className="block truncate text-[11px] leading-[14px] text-muted-foreground">{artist}</span>
      </button>
      <span className="relative mt-1 flex items-center justify-between">
        <button type="button" className={step} onClick={() => media.step(-1)} aria-label={t('common.onceki_parca')}><SkipBack className="size-4 fill-current" /></button>
        <button type="button" onClick={media.toggle} aria-label={media.playing ? t('common.duraklat') : t('common.oynat')} className="grid size-9 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground outline-none transition-transform duration-150 hover:scale-105 active:scale-90 focus-visible:ring-2 focus-visible:ring-ring">
          {media.playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 translate-x-px fill-current" />}
        </button>
        <button type="button" className={step} onClick={() => media.step(1)} aria-label={t('common.sonraki_parca')}><SkipForward className="size-4 fill-current" /></button>
      </span>
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-foreground/[0.07]">
        <span className="block h-full w-full origin-left bg-[var(--media-ink)] transition-transform duration-[250ms] ease-linear" style={{ transform: `scaleX(${(clock.percent || 0) / 100})` }} />
      </span>
    </div>
  );
}
