// The taskbar's quick control centre: one grid of tiles (ui/Bento.jsx) for what is done daily. The two radios beside what is
// playing, four switches whose icons move, the phone's sounds as tall bars with where they come out, battery and clipboard. A pressed part grows into its page (ui/Morph.jsx); the pages (`QuickPage`) are the tray panel's too.
import React, { forwardRef, useEffect, useState } from 'react';
import ClipboardRow from '../clipboard/ClipboardRow.jsx';
import { AlarmClock, AudioLines, Bell, ChevronRight, MonitorCog, Music4, Phone } from 'lucide-react';
import { PanelLook, PanelShell } from './PanelShell.jsx';
import { MorphStage } from '../ui/Morph.jsx';
import { Segmented } from '../flyout/parts.jsx';
import SubBar from '../flyout/SubBar.jsx';
import { BatteryChip, PlayingTile, RadioTiles, SwitchRow } from './ControlTiles.jsx';
import VolumeBar from './VolumeBar.jsx';
import { PANEL_SIZE, TILE } from '../ui/Bento.jsx';
import { useMediaDeck } from '../state/useMediaDeck.js';
import { useSystemStore } from '../state/systemStore.js';
import { updateSettings, useLiveSettings } from '../settings/liveSettings.js';
import { useAudioMixerStore } from '../state/audioMixerStore.js';
import { appNameOf } from '../state/mediaSessions.js';
import { useWindowStore } from '../window/windowStore.js';
import { MixerRow } from './MixerRow.jsx';
import { MixerSection } from './MixerSection.jsx';
import AppMixerRow from './AppMixerRow.jsx';
import SyncFineTune from './SyncFineTune.jsx';
import BatteryDetail from './BatteryDetail.jsx';
import WifiDetail from './WifiDetail.jsx';
import BluetoothDetail from './BluetoothDetail.jsx';
import { Switch, SwitchThumb } from '../ui/Switch.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { ROUTE_OPTIONS, routeOption } from '../ui/audioRouting.jsx';
import { useConnectivityStore } from '../state/connectivityStore.js';
import MultiFocusChip from '../audioFocus/MultiFocusChip.jsx';
import { cn } from '../lib/utils.js';
import { t as tt } from '../i18n/index.js';

// The phone's four sound streams (Android stream ids). Locked and empty until the phone has said how loud they are.
const PHONE_SOUNDS = [
  { id: 'media', stream: 3, icon: Music4, label: 'taskbar.medya_sesi' },
  { id: 'ring', stream: 2, icon: Phone, label: 'taskbar.zil_sesi' },
  { id: 'notification', stream: 5, icon: Bell, label: 'taskbar.bildirim_sesi' },
  { id: 'alarm', stream: 4, icon: AlarmClock, label: 'taskbar.alarm_sesi' },
];

/** The phone's own sounds, knobless (a click never jumps them). */
function PhoneSounds({ rowClass }) {
  const streams = useSystemStore((s) => s.volumeStreams) || [];
  return PHONE_SOUNDS.map(({ id, stream, icon, label }) => {
    const live = streams.find((v) => v.id === stream);
    return (
      <MixerRow
        key={id}
        icon={icon}
        label={tt(label)}
        value={live?.current ?? 0}
        max={live?.max ?? 1}
        disabled={!live}
        onChange={(value) => useSystemStore.getState().setStreamVolumeLevel?.(stream, value)}
        className={rowClass}
      />
    );
  });
}

/** Where the phone's sound comes out: 'phone' | 'pc' (DeX) | 'both'. With per-app audio (Android 13+) it is the DEFAULT of the
 *  apps that have no route of their own. */
function useOutput() {
  const value = useLiveSettings()?.audio_output_mode || 'pc';
  const isDefault = useAudioMixerStore((s) => s.supported);
  const onChange = (next) => updateSettings({ audio_output_mode: next, enable_audio: next !== 'phone' }).catch(() => {});
  return {
    title: isDefault ? tt('taskbar.varsayilan_cikis') : tt('common.ses_cikisi'),
    tip: isDefault ? tt('taskbar.kendi_cikisi_secilmemis_uygulamalar') : undefined,
    choice: (
      <Segmented
        ink
        label={tt('taskbar.ses_cikisi_hedefi')}
        value={routeOption(value).value}
        onChange={onChange}
        options={ROUTE_OPTIONS.map(({ value: route, label, icon }) => ({ value: route, label, icon }))}
      />
    ),
  };
}

export const QuickSettings = forwardRef(function QuickSettings({
  view = 'main',
  onView,
  wifi = null,
  bluetooth = null,
  onWifi,
  onBluetooth,
  onDex,
  onMedia,
  ...motionProps
}, ref) {
  const setView = onView || (() => {});
  const toggle = (key) => {
    const own = key === 'wifi' ? onWifi : onBluetooth;
    if (own) own();
    else useSystemStore.getState().toggleHardwareState?.(key);
  };

  useEffect(() => {
    const system = useSystemStore.getState();
    system.fetchBatteryInfo?.();
    system.fetchHardwareStates?.();
    system.fetchVolumeStreams?.();
  }, [view]);

  // The phone's power button / a scrcpy spawn can change the panel behind our back. The phone PUSHES every change
  // (device_states_update → setHardwareStates), so the tiles follow it; this slow re-read is only the safety net.
  useEffect(() => {
    const id = setInterval(() => useSystemStore.getState().fetchHardwareStates?.(), 60000);
    return () => clearInterval(id);
  }, []);

  return (
    <PanelShell
      ref={ref} {...motionProps}
      // One height for every page: going to the mixer or Wi-Fi and back never makes the panel jump. The first page fills it (the
      // phone's sounds take what is left), so it has no empty middle either.
      className={cn('right-4', PANEL_SIZE)}
    >
      <PanelLook.Provider value>
        <MorphStage
          className="h-full"
          view={view === 'main' ? null : view}
          base={<Main onView={setView} onRadio={toggle} onDex={onDex} onMedia={onMedia} />}
        >
          {(page) => (
            <div className="h-full px-3 pb-3">
              <QuickPage view={page} onBack={() => setView('main')} onRadio={toggle} wifi={wifi} bluetooth={bluetooth} />
            </div>
          )}
        </MorphStage>
      </PanelLook.Provider>
    </PanelShell>
  );
});

function Main({ onView, onRadio, onDex, onMedia }) {
  // The icons of what is on play when the panel opens (the first paint never moves; the next value replays them).
  const [play, setPlay] = useState(0);
  const media = useMediaDeck();
  const output = useOutput();
  const streams = useSystemStore((s) => s.volumeStreams) || [];
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPlay(1));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <header className="flex h-8 shrink-0 items-center gap-2 pl-1">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{tt('taskbar.hizli_kontrol_merkezi')}</h2>
        <BatteryChip onView={onView} />
        {/* The DeX panel is about the windows, not the phone: a way there in the header, not among the phone's controls. */}
        {onDex && (
          <IconButton label={tt('taskbar.dex_hizli_ayarlari')} tooltipPosition="bottom" tooltipAlign="end" onClick={onDex}>
            <MonitorCog />
          </IconButton>
        )}
      </header>
      <div className="grid h-[148px] shrink-0 grid-cols-2 gap-2">
        <div className="grid min-w-0 grid-rows-2 gap-2"><RadioTiles play={play} onView={onView} onRadio={onRadio} /></div>
        <PlayingTile media={media} onOpen={onMedia} />
      </div>
      <SwitchRow play={play} className="h-[62px]" />
      {/* Everything about sound in one card: how loud, and where. The card itself grows into the apps' own levels. */}
      <section data-morph="mixer" aria-label={tt('common.ses')} className={cn(TILE, 'flex min-h-0 flex-1 flex-col p-2.5')}>
        <header className="-mt-1 mb-1 flex h-7 shrink-0 items-center justify-between pl-1">
          <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{tt('common.ses')}</h3>
          <button
            type="button"
            aria-label={`${tt('flyout.mikser')} · ${tt('flyout.uygulamalar')}`}
            onClick={() => onView('mixer')}
            className="flex h-7 cursor-pointer items-center gap-0.5 rounded-full pl-2.5 pr-1.5 text-[12px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span data-fly="title">{tt('flyout.uygulamalar')}</span>
            <ChevronRight className="size-3.5" />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 gap-2">
          {PHONE_SOUNDS.map(({ id, stream, icon, label }) => {
            const live = streams.find((v) => v.id === stream);
            return (
              <VolumeBar
                key={id}
                icon={icon}
                label={tt(label)}
                value={live?.current ?? 0}
                max={live?.max ?? 1}
                disabled={!live}
                onChange={(value) => useSystemStore.getState().setStreamVolumeLevel?.(stream, value)}
              />
            );
          })}
        </div>
        <div className="mt-2 shrink-0" title={output.tip}>{output.choice}</div>
      </section>
      {/* Every job of the clipboard is one press here. */}
      <ClipboardRow className={cn(TILE, 'h-[46px] pl-3 pr-1.5')} />
    </div>
  );
}

/** One of the control centre's pages with its own back bar: 'mixer' | 'wifi' | 'bluetooth' | 'battery'. Shared with the tray panel.
 *  `phoneSounds`: the host's first screen does not have the phone's sounds, so its mixer does. */
export function QuickPage({ view, onBack, onRadio, wifi = null, bluetooth = null, phoneSounds = false }) {
  const states = useSystemStore((s) => s.hardwareStates) || {};
  // null: not known yet
  const on = view === 'wifi' ? states.wifi ?? wifi : states.bluetooth ?? bluetooth;
  // A toggle changes what the page shows: re-read shortly after (the radio needs a moment).
  const switchRadio = () => {
    if (onRadio) onRadio(view);
    else useSystemStore.getState().toggleHardwareState?.(view);
    setTimeout(() => {
      const store = useConnectivityStore.getState();
      if (view === 'wifi') store.loadWifi();
      else store.loadBt();
    }, 1500);
  };
  const bar = (title, action) => (
    <div className="-mx-3 shrink-0"><SubBar title={title} onBack={onBack} backLabel={tt('taskbar.hizli_ayarlara_don')} action={action} /></div>
  );

  if (view === 'battery') {
    return <div className="flex h-full flex-col">{bar(tt('common.pil'))}<BatteryDetail /></div>;
  }
  if (view === 'mixer') return <div className="flex h-full flex-col">{bar(phoneSounds ? tt('flyout.mikser') : tt('flyout.uygulamalar'))}<MixerPage phoneSounds={phoneSounds} /></div>;
  const isWifi = view === 'wifi';
  return (
    <div className="flex h-full flex-col">
      {bar(isWifi ? tt('taskbar.wi_fi') : tt('taskbar.bluetooth'), (
        <Switch size="lg" checked={on === true} label={isWifi ? tt('taskbar.wi_fi_ac_kapat') : tt('taskbar.bluetooth_ac_kapat')} onChange={switchRadio} />
      ))}
      <div data-morph-fade className="dex-scroll min-h-0 flex-1 overflow-y-auto">
        {isWifi ? <WifiDetail enabled={on} onSwitch={switchRadio} /> : <BluetoothDetail enabled={on} onSwitch={switchRadio} />}
      </div>
    </div>
  );
}

function MixerPage({ phoneSounds }) {
  const mode = useAudioMixerStore((s) => s.mode);
  const output = useOutput();
  return (
    <div data-morph-fade className="dex-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-1">
      <MultiFocusChip className="mb-1.5" />
      <AppAudioSection mode={mode} fill={!phoneSounds} />
      {phoneSounds && (
        <>
          <MixerSection title={tt('taskbar.telefon_android_akislari')}><PhoneSounds rowClass="py-0.5" /></MixerSection>
          <div className={cn(TILE, 'mt-2 p-2')}>
            <p className="px-1 pb-1.5 text-[11.5px] font-semibold text-muted-foreground" title={output.tip}>{output.title}</p>
            {output.choice}
          </div>
        </>
      )}
    </div>
  );
}

// "DeX'teki uygulamalar": one row per app shown in a window — or transferred from the Media Center —
// each on its own audio channel.
/** `fill`: the page has nothing else, so an empty list is said in the middle of it. */
function AppAudioSection({ mode, fill = false }) {
  const apps = useAudioMixerStore((s) => s.apps);
  const duckOthers = useAudioMixerStore((s) => s.duckOthers);
  const setDuckOthers = useAudioMixerStore((s) => s.setDuckOthers);
  const windows = useWindowStore((s) => s.windows);

  if (mode === 'legacy') {
    return (
      <p className="mt-2 rounded-2xl border border-border/60 bg-muted/35 px-3 py-2 text-[11px] text-muted-foreground">
       {tt('taskbar.uygulama_basina_ses_android_13')}
      </p>
    );
  }
  if (mode !== 'per_app') return null;

  const titleFor = (pkg) => {
    for (const w of windows) {
      if (w.package === pkg && w.title) return w.title;
      const task = w.tasks?.find((t) => t.package === pkg && t.title);
      if (task) return task.title;
    }
    return null;
  };
  const rows = Object.values(apps).filter((a) => a.windows?.length);
  if (!rows.length && fill) {
    return (
      <section aria-label={tt('taskbar.dex_teki_uygulamalar')} className="flex h-full flex-col items-center justify-center gap-3 px-6 pb-10 text-center">
        <span className="grid size-20 place-items-center rounded-full bg-muted text-muted-foreground"><AudioLines className="size-8" strokeWidth={1.7} /></span>
        <p className="text-[12px] leading-[18px] text-muted-foreground">{tt('taskbar.acik_uygulama_penceresi_yok_pencerede')}</p>
      </section>
    );
  }

  return (
    <MixerSection as="section" title={tt('taskbar.dex_teki_uygulamalar')} aria-label={tt('taskbar.dex_teki_uygulamalar')}>
      {rows.length ? (
        rows.map((app) => <AppMixerRow key={app.package} app={app} label={titleFor(app.package) || appNameOf(app.package)} />)
      ) : (
        <p className="py-2.5 text-[12px] leading-[17px] text-muted-foreground">
         {tt('taskbar.acik_uygulama_penceresi_yok_pencerede')}
        </p>
      )}
      {rows.some((a) => a.live_route === 'both') && <SyncFineTune className="border-t border-border/55" />}
      {rows.length > 1 && (
        <button type="button" role="switch" aria-checked={duckOthers} onClick={() => setDuckOthers(!duckOthers)} className="flex w-full cursor-pointer items-center gap-2 border-t border-border/55 py-1.5 text-left text-[11px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1">{tt('taskbar.odaktaki_pencere_disindakilerin')}</span>
          <SwitchThumb checked={duckOthers} />
        </button>
      )}
    </MixerSection>
  );
}

export default QuickSettings;
