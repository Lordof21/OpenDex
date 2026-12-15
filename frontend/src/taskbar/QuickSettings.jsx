// The taskbar's quick control centre, in the tray panel's language: Wi-Fi and Bluetooth as a phone draws them, six round
// controls whose icons move, the media volume, then where the sound goes and the clipboard. Its pages (mixer, Wi-Fi,
// Bluetooth, battery) are the tray panel's own, with the round back button. The tray panel shows only those pages.
import React, { useContext, useEffect, useState, forwardRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import ClipboardRow from '../clipboard/ClipboardRow.jsx';
import { AlarmClock, Bell, MonitorCog, Music4, Phone } from 'lucide-react';
import { EmbeddedPanel, PanelLook, PanelShell } from './PanelShell.jsx';
import { Travel } from '../ui/travel.jsx';
import { Segmented } from '../flyout/parts.jsx';
import SubBar from '../flyout/SubBar.jsx';
import { PhoneControls } from '../flyout/panes/PhonePane.jsx';
import { MediaWidget } from './MediaWidget.jsx';
import { useMediaDeck } from '../state/useMediaDeck.js';
import { CARD } from '../flyout/parts.jsx';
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
import { subviewMotion } from '../ui/motion.js';
import { useConnectivityStore } from '../state/connectivityStore.js';
import MultiFocusChip from '../audioFocus/MultiFocusChip.jsx';
import { cn } from '../lib/utils.js';
import { t as tt } from '../i18n/index.js';

const PHONE_SOUNDS = [
  { id: 'media', icon: Music4, label: 'taskbar.medya_sesi' },
  { id: 'ring', icon: Phone, label: 'taskbar.zil_sesi' },
  { id: 'notification', icon: Bell, label: 'taskbar.bildirim_sesi' },
  { id: 'alarm', icon: AlarmClock, label: 'taskbar.alarm_sesi' },
];

export const QuickSettings = forwardRef(function QuickSettings({
  view = 'main',
  onView,
  wifi = true,
  bluetooth = true,
  onWifi,
  onBluetooth,
  onDex,
  onMedia,
  ...motionProps
}, ref) {
  const setView = onView || (() => {});
  // The tray panel is a fixed 376×560: its mixer uses tighter rows so it fits without scrolling.
  const embedded = useContext(EmbeddedPanel);
  const rowClass = embedded ? 'py-0.5' : undefined;
  const systemStore = useSystemStore();
  const hardwareStates = systemStore?.hardwareStates || {};
  const volumeStreams = systemStore?.volumeStreams || [];

  // The detail pages' own switches.
  const wifiOn = hardwareStates.wifi !== false && wifi;
  const btOn = hardwareStates.bluetooth !== false && bluetooth;
  const toggleWifi = onWifi || (() => systemStore?.toggleHardwareState?.('wifi'));
  const toggleBluetooth = onBluetooth || (() => systemStore?.toggleHardwareState?.('bluetooth'));
  // The icons of what is on play when the panel opens (the first paint never moves; the next value replays them).
  const [play, setPlay] = useState(0);
  const media = useMediaDeck();
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPlay(1));
    return () => cancelAnimationFrame(frame);
  }, []);

  // A toggle changes what the detail page shows: re-read shortly after (the radio needs a moment).
  const toggleFromDetail = (key) => {
    (key === 'wifi' ? toggleWifi : toggleBluetooth)();
    setTimeout(() => {
      const store = useConnectivityStore.getState();
      if (key === 'wifi') store.loadWifi();
      else store.loadBt();
    }, 1500);
  };

  // Audio output routing from settings, in the route words: 'phone' | 'pc' (DeX) | 'both' (İkisi). With per-app audio
  // (Android 13+) it is the DEFAULT route of apps that have no route of their own.
  const output = useLiveSettings()?.audio_output_mode || 'pc';
  const audioMode = useAudioMixerStore((s) => s.mode);
  const perAppSupported = useAudioMixerStore((s) => s.supported);

  useEffect(() => {
    systemStore?.fetchBatteryInfo?.();
    systemStore?.fetchHardwareStates?.();
    systemStore?.fetchVolumeStreams?.();
  }, [view]);

  // The phone's power button / a scrcpy spawn can change the panel behind our back: while this
  // panel is open, re-read the real state so the tile never shows a stale value.
  useEffect(() => {
    const id = setInterval(() => systemStore?.fetchHardwareStates?.(), 5000);
    return () => clearInterval(id);
  }, []);

  const handleOutputChange = (newVal) => {
    updateSettings({ audio_output_mode: newVal, enable_audio: newVal !== 'phone' }).catch(() => {});
  };

  // Streams: 3: Media, 2: Ring, 5: Notification, 4: Alarm
  const mediaStream = volumeStreams.find((s) => s.id === 3);
  const ringStream = volumeStreams.find((s) => s.id === 2);
  const notifStream = volumeStreams.find((s) => s.id === 5);
  const alarmStream = volumeStreams.find((s) => s.id === 4);

  const channelVolumes = {
    media: mediaStream?.current ?? 18,
    mediaMax: mediaStream?.max ?? 30,
    ring: ringStream?.current ?? 10,
    ringMax: ringStream?.max ?? 15,
    notification: notifStream?.current ?? 8,
    notificationMax: notifStream?.max ?? 15,
    alarm: alarmStream?.current ?? 12,
    alarmMax: alarmStream?.max ?? 15,
  };

  // The same four streams as the mixer's, keyed for the controls page.
  const sounds = {
    media: { stream: 3, value: channelVolumes.media, max: channelVolumes.mediaMax },
    ring: { stream: 2, value: channelVolumes.ring, max: channelVolumes.ringMax },
    notification: { stream: 5, value: channelVolumes.notification, max: channelVolumes.notificationMax },
    alarm: { stream: 4, value: channelVolumes.alarm, max: channelVolumes.alarmMax },
  };

  const handleStreamChange = (streamId, val) => {
    systemStore?.setStreamVolumeLevel?.(streamId, val);
  };

  const direction = view === 'main' ? -1 : 1;

  return (
    <PanelShell
      ref={ref} {...motionProps}
      // One height for every page: going to the mixer or Wi-Fi and back never makes the panel jump. The controls page fills it
      // (the phone's sounds take what is left), so it has no empty middle either.
      className="right-4 h-[min(580px,calc(100vh-82px))] w-[min(380px,calc(100vw-32px))] overflow-hidden p-2.5"
    >
      <PanelLook.Provider value>
      <AnimatePresence initial={false} mode="wait" custom={direction}>
        {view === 'main' && (
          <motion.div
            key="quick-main"
            className="flex h-full flex-col gap-2"
            {...subviewMotion(-1)}
          >
            <header className="flex h-9 shrink-0 items-center gap-2 pl-1.5">
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{tt('taskbar.hizli_kontrol_merkezi')}</h2>
              {/* The DeX panel is about the windows, not the phone: a way there in the header, not among the phone's controls. */}
              {onDex && (
                <IconButton label={tt('taskbar.dex_hizli_ayarlari')} tooltipPosition="bottom" tooltipAlign="end" onClick={onDex}>
                  <MonitorCog />
                </IconButton>
              )}
            </header>
            <PhoneControls play={play} onView={setView} onRadio={(key) => (key === 'wifi' ? toggleWifi : toggleBluetooth)()} />
            {/* What is playing, as a phone's control centre shows it; pressing it opens the media centre. */}
            {media.active && (
              <MediaWidget
                wide
                media={media.active}
                playing={media.playing}
                count={media.sessions.length}
                onOpen={onMedia}
                onToggle={media.toggle}
                onStep={media.step}
                onSeek={(percent) => media.seek(media.active.id, percent)}
              />
            )}
            {/* The phone's sounds, knobless (a click never jumps them): the rows share the height that is left. */}
            <section aria-label={tt('taskbar.telefon_android_akislari')} className={cn(CARD, 'flex min-h-0 flex-1 flex-col px-3 py-1.5')}>
              <p className="shrink-0 pt-0.5 text-[11.5px] font-semibold text-muted-foreground">{tt('taskbar.telefon_android_akislari')}</p>
              <div className="flex min-h-0 flex-1 flex-col justify-evenly">
                {PHONE_SOUNDS.map(({ id, icon, label }) => (
                  <MixerRow
                    key={id}
                    icon={icon}
                    label={tt(label)}
                    value={sounds[id].value}
                    max={sounds[id].max}
                    onChange={(val) => handleStreamChange(sounds[id].stream, val)}
                    className="border-b-0 py-0.5"
                  />
                ))}
              </div>
            </section>
            {/* What the PC does with the phone's sound and clipboard, under the controls. */}
            <OutputSelector value={output} onChange={handleOutputChange} isDefault={perAppSupported} />
            <ClipboardRow className="rounded-full bg-card pl-3" />
          </motion.div>
        )}

        {view === 'mixer' && (
          <motion.div
            key="quick-mixer"
            className="flex h-full flex-col"
            {...subviewMotion(1)}
          >
            <QuickSubHeader
              // In the tray panel the title is the word that was pressed.
              title={<Travel id="mixer">{tt('flyout.mikser')}</Travel>}
              onBack={() => setView('main')}
            />
            <div className="dex-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-1">
              <MultiFocusChip className="mb-1.5" />
              <AppAudioSection mode={audioMode} />
              <MixerSection title={tt('taskbar.telefon_android_akislari')}>
                <MixerRow
                  icon={Music4}
                  label={tt('taskbar.medya_sesi')}
                  value={channelVolumes.media}
                  max={channelVolumes.mediaMax}
                  onChange={(val) => handleStreamChange(3, val)}
                  className={rowClass}
                />
                <MixerRow
                  icon={Phone}
                  label={tt('taskbar.zil_sesi')}
                  value={channelVolumes.ring}
                  max={channelVolumes.ringMax}
                  onChange={(val) => handleStreamChange(2, val)}
                  className={rowClass}
                />
                <MixerRow
                  icon={Bell}
                  label={tt('taskbar.bildirim_sesi')}
                  value={channelVolumes.notification}
                  max={channelVolumes.notificationMax}
                  onChange={(val) => handleStreamChange(5, val)}
                  className={rowClass}
                />
                <MixerRow
                  icon={AlarmClock}
                  label={tt('taskbar.alarm_sesi')}
                  value={channelVolumes.alarm}
                  max={channelVolumes.alarmMax}
                  onChange={(val) => handleStreamChange(4, val)}
                  className={rowClass}
                />
              </MixerSection>
              <div className="mt-2">
                <OutputSelector value={output} onChange={handleOutputChange} isDefault={perAppSupported} />
              </div>
            </div>
          </motion.div>
        )}

        {view === 'wifi' && (
          <motion.div
            key="quick-wifi"
            className="flex h-full flex-col"
            {...subviewMotion(1)}
          >
            <QuickSubHeader
              title={<Travel id="wifi">{tt('taskbar.wi_fi')}</Travel>}
              onBack={() => setView('main')}
              action={
                <Switch size="lg" checked={wifiOn} label={tt('taskbar.wi_fi_ac_kapat')} onChange={() => toggleFromDetail('wifi')} />
              }
            />
            <div className="dex-scroll min-h-0 flex-1 overflow-y-auto">
              <WifiDetail enabled={wifiOn} />
            </div>
          </motion.div>
        )}

        {view === 'bluetooth' && (
          <motion.div
            key="quick-bluetooth"
            className="flex h-full flex-col"
            {...subviewMotion(1)}
          >
            <QuickSubHeader
              title={<Travel id="bluetooth">{tt('taskbar.bluetooth')}</Travel>}
              onBack={() => setView('main')}
              action={
                <Switch
                  size="lg"
                  checked={btOn}
                  label={tt('taskbar.bluetooth_ac_kapat')}
                  onChange={() => toggleFromDetail('bluetooth')}
                />
              }
            />
            <div className="dex-scroll min-h-0 flex-1 overflow-y-auto">
              <BluetoothDetail enabled={btOn} />
            </div>
          </motion.div>
        )}

        {view === 'battery' && (
          <motion.div
            key="quick-battery"
            className="flex h-full flex-col"
            {...subviewMotion(1)}
          >
            <QuickSubHeader
              title={tt('common.pil')}
              onBack={() => setView('main')}
            />
            <BatteryDetail />
          </motion.div>
        )}
      </AnimatePresence>
      </PanelLook.Provider>
    </PanelShell>
  );
});

/** The round frosted back button and the page's name, as on a phone (no header bar). */
function QuickSubHeader({ title, onBack, action }) {
  return (
    <div className="-mx-2.5 -mt-2.5 shrink-0">
      <SubBar title={title} onBack={onBack} backLabel={tt('taskbar.hizli_ayarlara_don')} action={action} />
    </div>
  );
}

// "DeX'teki uygulamalar": one row per app shown in a window — or transferred from the Media Center —
// each on its own audio channel.
function AppAudioSection({ mode }) {
  const apps = useAudioMixerStore((s) => s.apps);
  const duckOthers = useAudioMixerStore((s) => s.duckOthers);
  const setDuckOthers = useAudioMixerStore((s) => s.setDuckOthers);
  const windows = useWindowStore((s) => s.windows);

  if (mode === 'legacy') {
    return (
      <p className="mt-2 rounded-2xl border border-border/60 bg-muted/35 px-3 py-2 text-[10.5px] text-muted-foreground">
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

  return (
    <MixerSection as="section" title={tt('taskbar.dex_teki_uygulamalar')} aria-label={tt('taskbar.dex_teki_uygulamalar')}>
      {rows.length ? (
        rows.map((app) => <AppMixerRow key={app.package} app={app} label={titleFor(app.package) || appNameOf(app.package)} />)
      ) : (
        <p className="py-2.5 text-[10.5px] text-muted-foreground">
         {tt('taskbar.acik_uygulama_penceresi_yok_pencerede')}
        </p>
      )}
      {rows.some((a) => a.live_route === 'both') && <SyncFineTune className="border-t border-border/55" />}
      {rows.length > 1 && (
        <button type="button" role="switch" aria-checked={duckOthers} onClick={() => setDuckOthers(!duckOthers)} className="flex w-full cursor-pointer items-center gap-2 border-t border-border/55 py-1.5 text-left text-[10.5px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1">{tt('taskbar.odaktaki_pencere_disindakilerin')}</span>
          <SwitchThumb checked={duckOthers} />
        </button>
      )}
    </MixerSection>
  );
}

function OutputSelector({ value, onChange, isDefault = false }) {
  return (
    // Name above, choices across the whole width: beside the name "Phone" did not fit.
    <div className="rounded-2xl border border-border/70 bg-card p-2 shadow-xs">
      <p className="px-1 pb-1.5 text-[11.5px] font-semibold text-muted-foreground" title={isDefault ? tt('taskbar.kendi_cikisi_secilmemis_uygulamalar') : undefined}>{isDefault ? tt('taskbar.varsayilan_cikis') : tt('common.ses_cikisi')}</p>
      <Segmented ink label={tt('taskbar.ses_cikisi_hedefi')} value={routeOption(value).value} onChange={onChange} options={ROUTE_OPTIONS.map(({ value: route, label, icon }) => ({ value: route, label, icon }))} />
    </div>
  );
}

export default QuickSettings;
