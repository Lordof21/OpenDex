// Composition root: desktop ground + panels + taskbar + overlays, plus the two
// global input layers (WM shortcuts before injection) and startup
// wiring (capability check, event stream, session audio, notices).

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import Desktop from './desktop/Desktop/Desktop.jsx';
import WindowFrame from './window/WindowFrame/WindowFrame.jsx';
import Taskbar from './taskbar/Taskbar/Taskbar.jsx';
import DexQuickPanelHost from './taskbar/DexQuickPanelHost.jsx';
import SettingsPanel from './settings/SettingsPanel.jsx';
import ConnectDialog from './devices/ConnectDialog.jsx';
import WifiSafetyDialog from './devices/wifiSafety/WifiSafetyDialog.jsx';
import PortExitDialog from './devices/wifiSafety/PortExitDialog.jsx';
import RadioGuardDialog from './devices/RadioGuardDialog.jsx';
import HotspotBandHint from './wireless/HotspotBandHint.jsx';
import { useAppSearchSync } from './links/useAppSearchSync.js';
import { useWindowsToasts } from './winToasts/useWindowsToasts.js';
import UpdateAvailableDialog from './updates/UpdateAvailableDialog.jsx';
import { useUpdatesStore } from './updates/updatesStore.js';
import { useDeviceHubStore } from './devices/deviceHubStore.js';
import Toasts from './ui/Toasts.jsx';
import ToastContainer from './notifications/ToastContainer.jsx';
import { useDesktopFit } from './window/useDesktopFit.js';
import { useWindowStore } from './window/windowStore.js';
import { useSystemStore } from './state/systemStore.js';
import { connectEventStream } from './events/eventStream.js';
import { installFilesEvents } from './files/filesEvents.js';
import { focusedAudioWindowId as focusedAudioWindowIdOf } from './window/audioFocus.js';
import { runStartupChecks, resolveEffectiveVideoCodec } from './startup/capabilityCheck.js';
import { getSettings } from './settings/settingsApi.js';
import { useLiveSettings } from './settings/liveSettings.js';
import { sessionAudioPlayer } from './media/audioPlayer.js';
import { isLegacyAudioMode, useAudioMixerStore } from './state/audioMixerStore.js';

import BootSplash from './startup/BootSplash.jsx';
import { useDesktopHost } from './flyout/desktopHost.js';
import { useAway } from './presence/away.js';
import { useAppDrop } from './drops/appDrop.js';
import DropHint from './drops/DropHint.jsx';
import SetupDialog from './setup/SetupDialog.jsx';
import CompanionSurface from './devices/CompanionPanel.jsx';
import WallpaperLayer from './desktop/wallpaper/WallpaperLayer.jsx';
import SharpenFilters from './window/SharpenFilters.jsx';
import { useWallpaper, useWallpaperSlideshow } from './desktop/wallpaper/useWallpaper.js';
const PipApp = lazy(() => import('./window/PipApp.jsx'));
const WorkspacePipApp = lazy(() => import('./window/workspacePip/WorkspacePipApp.jsx'));
import SnapIndicator from './window/SnapIndicator.jsx';
import AltTabSwitcher from './window/AltTabSwitcher.jsx';
import ShortcutsDialog from './window/ShortcutsDialog.jsx';
import CloseQuestionDialog from './shell/CloseQuestionDialog.jsx';
import { useInterfaceSize } from './shell/interfaceSize.js';
import { useHeldTrue } from './ui/useHeldTrue.js';
import { installWebviewMemoryGovernor } from './lib/webviewMemory.js';
import { useAudioFocusStore } from './state/audioFocusStore.js';
import { t } from './i18n/index.js';

/**
 * The open windows: the ONE part of the desktop subscribed to the whole window list. A change in one window (focus, fps, its box
 * every frame of a resize spring) redraws this layer — each frame is memoized — instead of the whole app (taskbar, dialogs, …).
 */
function WindowLayer({ settings }) {
  const windows = useWindowStore((s) => s.windows);
  return (
    <AnimatePresence>
      {windows.map((win) => (
        <WindowFrame key={win.id} win={win} settings={settings} />
      ))}
    </AnimatePresence>
  );
}

export default function App() {
  const [backendHealthy, setBackendHealthy] = useState(false);
  const hasWindows = useWindowStore((s) => s.windows.length > 0);
  const snapSide = useWindowStore((s) => s.snapSide);
  const connectionState = useSystemStore((s) => s.connectionState);
  const audioMode = useAudioMixerStore((s) => s.mode);
  // The window whose audio "has focus" (ducking): a Workspace container's focused task, a crop window's source task.
  const focusedAudioWindowId = useWindowStore((s) => focusedAudioWindowIdOf(s.windows));
  // Canlı proje ayarları (tek kaynak); backend sağlıklı hâle gelince tazelenir.
  const settings = useLiveSettings(backendHealthy);

  const urlParams = new URLSearchParams(window.location.search);
  const pipWinId = urlParams.get('pip');
  const workspacePipTaskId = urlParams.get('wspip');

  // ---- startup: capabilities, event stream, initial device state -----------
  useEffect(() => {
    if (!backendHealthy) return;
    Promise.all([runStartupChecks(), getSettings().catch(() => null)]).then(
      ([{ engine, codecs }, projectSettings]) => {
        const effectiveCodec = resolveEffectiveVideoCodec(projectSettings?.video_codec);
        const kind = effectiveCodec === 'h265' ? 'hevc' : effectiveCodec === 'av1' ? 'av1' : 'h264';
        const codecSupported = codecs[kind];
        // "auto" is whatever decodes here; a codec the user chose is replaced by it, and that is worth saying.
        if (!codecSupported && (!codecs.video || (projectSettings?.video_codec || 'auto') !== 'auto')) {
          const label = { hevc: 'HEVC (H.265)', av1: 'AV1', h264: 'H.264' }[kind];
          useSystemStore
            .getState()
            .pushToast(t('startup.codec_yok', { engine, codec: label }));
        }
      },
    );
    installFilesEvents();                                       // fs_transfer / fs_changed → aktarım ve klasör durumu
    // Yeni sürüm: son bilinen sonuç (simge noktası) + "güncellendi" bildirimi. Yalnız ana pencerede (PiP'ler bu satıra gelmeden döner).
    useUpdatesStore.getState().load().then(() => useUpdatesStore.getState().announceUpdated());
    connectEventStream();
    useWindowStore.getState().syncWindowsWithBackend();

    const onFocus = () => {
      useWindowStore.getState().syncWindowsWithBackend();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [backendHealthy]);

  // Device list and connection state are pushed by the backend (devices_changed) and read once whenever the event
  // stream (re)connects — wireless/deviceState.js. Nothing polls.

  // ---- audio -----------------------------------------------------------------------------------------------
  // Android 13+: every window has its own channel (audioMixerStore/appAudioMixer, driven by backend events).
  // Legacy (Android ≤12 / old daemon): ONE session stream, whenever the output mode sends phone sound to the laptop.
  // Never both at once — they would capture the same app twice (echo).
  useEffect(() => {
    if (backendHealthy) useAudioMixerStore.getState().refresh();
  }, [backendHealthy]);

  useEffect(() => {
    // Telefon (phone) is the only route that does not play on DeX; İkisi (both) and DeX (pc) do.
    const shouldPlayOnDex = settings?.audio_output_mode !== 'phone' && settings?.enable_audio !== false;
    if (backendHealthy && shouldPlayOnDex && isLegacyAudioMode(audioMode)) {
      sessionAudioPlayer.start();
    } else {
      sessionAudioPlayer.stop();
    }
    return () => {
      sessionAudioPlayer.stop();
    };
  }, [backendHealthy, settings?.enable_audio, settings?.audio_output_mode, audioMode]);

  useEffect(() => {
    useAudioMixerStore.getState().setFocusedWindow(focusedAudioWindowId);
  }, [focusedAudioWindowId]);

  // The engine keeps a closed stream window's memory for minutes: lower the WebView2 memory target while nothing is playing.
  // Main window only: a PiP webview has its own (empty) store and would conclude that nothing is playing while it IS the video.
  const isMainWindow = !pipWinId && !workspacePipTaskId;
  useEffect(() => (isMainWindow ? installWebviewMemoryGovernor(useWindowStore) : undefined), [isMainWindow]);

  useDesktopHost(isMainWindow && backendHealthy);      // the tray panel's windows and commands
  useAway(isMainWindow && backendHealthy, settings?.panic_hotkey, settings?.show_hotkey);   // lock, sleep, the system-wide keys
  useInterfaceSize(isMainWindow);
  useDesktopFit(isMainWindow);                         // windows stay reachable when the desktop gets smaller
  const dropOver = useAppDrop(isMainWindow && backendHealthy);        // APKs and files dragged from Explorer
  useAppSearchSync(isMainWindow && backendHealthy ? settings?.windows_search_apps : undefined, connectionState === 'connected');
  useWindowsToasts(isMainWindow && backendHealthy, settings?.windows_notifications, settings?.windows_notifications_hide_content,
    JSON.stringify([settings?.windows_notifications_level, settings?.windows_notifications_apps]));

  // The phone's "several apps at once" flag: a page that loaded after the phone was bound still learns its last reading; a phone
  // that is gone leaves nothing behind (the backend pushes every later change as multi_audio_focus_update).
  useEffect(() => {
    if (!isMainWindow) return;
    if (connectionState === 'connected') useAudioFocusStore.getState().load();
    else if (connectionState === 'disconnected') useAudioFocusStore.getState().reset();
  }, [isMainWindow, connectionState]);

  // ---- global keyboard routing & AppLauncher shortcut ---
  useEffect(() => {
    const onKeyDown = (e) => {
      // Cmd+K or Ctrl+K -> App launcher search palette; while the OpenDeX Settings window has focus it belongs to its own search
      // (SettingsPanel listens for it).
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        const sys = useSystemStore.getState();
        if (sys.settingsOpen && !sys.settingsMinimized && sys.settingsFocused && !sys.launchpadOpen) return;
        e.preventDefault();
        useSystemStore.getState().toggleLaunchpad();
        return;
      }
      // Layer 1: window-manager shortcuts — consumed here, NEVER injected (keyboardInject.isWindowManagerShortcut
      // aynı tabloyu okur: canvas dinleyicileri tanınan tuşları telefona iletmez).
      useWindowStore.getState().handleWindowManagerShortcut(e);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const wallpaper = useWallpaper();
  useWallpaperSlideshow();
  // "Cihaz bağla" penceresi: istenince (Cihaz Merkezi "+", bağlantıyı kesince) ya da kendiliğinden — telefon yokken ve hiç
  // pencere yokken, kullanıcı kapatmadıysa. Bir telefon bağlanınca kapanır; kapatma kararı bir sonraki bağlantıya dek geçerli.
  // `useHeldTrue`: hemen başarısız olan bir bağlanma ("offline" adb kaydı) birkaç ms "connected"dan geçer — pencere bu yüzden
  // inip kalkıp QR dinleyicisini yeniden başlatmasın.
  const dialog = useDeviceHubStore((s) => s.dialog);
  const closeConnectDialog = useDeviceHubStore((s) => s.closeConnectDialog);
  const [pairingDismissed, setPairingDismissed] = useState(false);
  const autoPairing = useHeldTrue(connectionState === 'disconnected' && !hasWindows && !pairingDismissed, 1500);
  const stableConnected = !useHeldTrue(connectionState !== 'connected', 1200);
  useEffect(() => {
    if (!stableConnected) return;
    setPairingDismissed(false); // a new session: the next time there is none, the dialog may offer itself again
    closeConnectDialog();
  }, [stableConnected, closeConnectDialog]);
  const showConnect = dialog.open || autoPairing;
  const dismissConnect = () => {
    closeConnectDialog();
    setPairingDismissed(true);
  };

  if (pipWinId) {
    return <Suspense fallback={null}><PipApp winId={pipWinId} /></Suspense>;
  }

  if (workspacePipTaskId) {
    return <Suspense fallback={null}><WorkspacePipApp taskWindowId={workspacePipTaskId} /></Suspense>;
  }

  return (
    <div
      data-wallpaper-tone={wallpaper.tone}
      className="desktop-wallpaper relative flex h-full w-full flex-col overflow-hidden select-none"
    >
      {/* Kapak resmi: ilk çocuk → diğer her şey DOM sırasıyla üstüne biner (desktop/wallpaper/). */}
      <WallpaperLayer wallpaper={wallpaper} />

      {/* Global GPU Sharpening SVG Filter Kernels (Adaptive & Ultra Lanczos/CAS) */}
      <SharpenFilters />

      <AnimatePresence>
        {!backendHealthy && (
          <BootSplash onReady={() => setBackendHealthy(true)} />
        )}
      </AnimatePresence>

      {backendHealthy && (
        <>
          {/* Main Desktop Stage & Workspace Area (Takes all height above taskbar) */}
          <div className="relative min-h-0 flex-1 w-full overflow-hidden">
            <Desktop />

            <WindowLayer settings={settings} />

            <SnapIndicator snapSide={snapSide} />
          </div>

          {/* Physical Taskbar (takes real layout space h-[50px] shrink-0) */}
          <Taskbar />
          <DexQuickPanelHost />

          {/* Global Dialogs & Modals */}
          <ConnectDialog open={showConnect} onClose={dismissConnect} />
          <WifiSafetyDialog />
          <PortExitDialog />
          <RadioGuardDialog />
          <HotspotBandHint />
          <DropHint over={dropOver} />
          <SetupDialog />
          <UpdateAvailableDialog />
          <CompanionSurface />

          <SettingsPanel />
          <Toasts />
          <ToastContainer />
          <CloseQuestionDialog />
          <ShortcutsDialog />
          <AltTabSwitcher />
        </>
      )}
    </div>
  );
}
