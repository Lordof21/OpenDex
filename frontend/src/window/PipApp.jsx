// Tauri'nin açtığı PiP penceresi (`/?pip=<pencereId>`): ana pencereden AYRI bir JS dünyası. İşletim sistemi çerçevesi yoktur
// (decorations: false) — başlık, küçült / büyüt / kapat, sürükleme ve kenardan boyutlandırma bu dosyadaki ve window/pip/ altındaki
// kendi parçalarımızdır. Hub burada DeX'tekiyle aynı kancayı kullanır (titlebar/useWindowHub.js); pencereyi başka yere götüren
// eylemler (telefona aktar, Workspace'e gönder, kapat) ana pencereye komut olarak gider (pip/pipBridge.js).

import React, { useEffect, useRef, useState } from 'react';
import {
  useWindowStore, getSavedAppGeometry, settingsForWindow, targetDisplaySizeForMode, dpiPolicyOf, policyArgs, pipCanvasBox,
} from './windowStore.js';
import { devicePixelRatioSafe, pixelExactBox } from './windowMath/index.js';
import { connectEventStream } from '../events/eventStream.js';
import BootSplash from '../startup/BootSplash.jsx';
import { listenShell } from '../lib/tauriShell.js';
import { SCREENSHOT_EVENT } from '../links/launches.js';
import { takeScreenshot } from './screenshot.js';
import { useAppDrop } from '../drops/appDrop.js';
import DropHint from '../drops/DropHint.jsx';
import VideoCanvas from './VideoCanvas.jsx';
import SharpenFilters from './SharpenFilters.jsx';
import CaptureLayer from './CaptureLayer.jsx';
import { closeThisTauriWindow } from './titlebar/useOsWindowController.js';
import Toasts from '../ui/Toasts.jsx';
import { usePipShortcuts } from './pip/usePipShortcuts.js';
import PipFrame, { PipBooting, PipWaiting } from './pip/PipFrame.jsx';
import { usePipChrome } from './pip/usePipChrome.jsx';
import { usePipOsWindow } from './pip/usePipOsWindow.js';
import { servePipThumbnails } from './pip/pipThumbnail.js';
import { usePipResizeGhost } from './pip/usePipResizeGhost.js';
import { isPrimaryButtonDown, pickPipState, sendPipCommand } from './pip/pipBridge.js';
import { usePipStateSync } from './pip/usePipStateSync.js';
import { takeOverlayState } from './pip/pipOverlayState.js';
import { appTitleFor } from '../desktop/appRegistry.js';
import { getSettings } from '../settings/settingsApi.js';
import { useLiveSettings } from '../settings/liveSettings.js';
import { api } from '../lib/api.js';
import { invokeShell } from '../lib/tauriShell.js';
import { logger } from '../lib/logger.js';

const RESIZE_SETTLE_MS = 300;       // son resize olayından bu kadar sonra "durdu mu?" bakılır
const RELEASE_POLL_MS = 100;        // düğme hâlâ basılıysa bu aralıkla yeniden sorulur
const RELEASE_GIVE_UP_MS = 15_000;  // düğme bu kadar basılı görünürse (takılı durum) yine de uygulanır
const GONE_LOOKS = 3;                // the window is not in the backend's list: this many more looks (GONE_LOOK_MS apart), then the PiP closes itself
const GONE_LOOK_MS = 1500;
const GONE_CLOSE_MS = 3000;
const RETURN_LOOK_DELAY_MS = 800;   // telefondan dönüşte backend sanal ekranı yerine koyar; bu kadar sonra boyuta bakılır

export default function PipApp({ winId }) {
  const [backendHealthy, setBackendHealthy] = useState(false);
  const [settings, setSettings] = useState(null);
  const win = useWindowStore((s) => s.windows.find((w) => w.id === winId));
  const liveSettings = useLiveSettings(backendHealthy);
  const effectiveSettings = liveSettings || settings;
  const os = usePipOsWindow();
  // Edge-resizing, like a DeX window: the window keeps its box and picture while a dashed ghost window shows the new box; on release the new
  // size is asked for, and when its first frame arrives the window eases into the new box (pip/usePipResizeGhost.js).
  const contentRef = useRef(null);
  const releaseRef = useRef(null);   // set by the resize effect: asks for the size of the box the drag ended in
  const ghost = usePipResizeGhost({ os, contentRef, onRelease: (drag) => releaseRef.current?.(drag) ?? false });
  const ghostRef = useRef(ghost);
  ghostRef.current = ghost;
  // Newest header / OS-window state for the resize effect below (it must not re-run — and so re-ask — when they change).
  const frameRef = useRef({ headerOverlay: false, chromeless: false });
  const lookRef = useRef(null);      // a fresh look at the size (set by the resize effect)
  const lastAskedRef = useRef(null); // the stream size last asked for ({ w, h, dpi })
  // Ana pencerenin "hep üstte" durumu adres çubuğundan gelir (`&pin=1`): PiP onunla açılır.
  const pinnedAtOpen = new URLSearchParams(window.location.search).get('pin') === '1';

  useEffect(() => {
    if (!backendHealthy) return;
    connectEventStream();
    getSettings().then(setSettings).catch(() => {});

    // `null` = the backend could not answer (nothing is known); an array that lacks this window = the window is GONE (closed, or the backend
    // restarted since): a PiP that outlives its window would otherwise wait for it for ever, a blank rectangle on the desktop.
    let alive = true;
    let retry = null;
    const load = (attempt = 0) => Promise.all([
      api.get('/api/windows').catch(() => null),
      api.get('/api/apps').catch(() => []),
    ])
      .then(([windowsList, appsList]) => {
        if (!alive) return;
        const found = Array.isArray(windowsList) && windowsList.find((w) => w.window_id === winId);
        if (!found && Array.isArray(windowsList)) {
          // The desktop may still be creating it: a few looks, then the PiP closes itself.
          if (attempt < GONE_LOOKS) retry = setTimeout(() => load(attempt + 1), GONE_LOOK_MS);
          else closeThisTauriWindow();
          return;
        }
        if (found) {
          const appMeta = Array.isArray(appsList) && appsList.find((a) => a.package === found.package);
          const displayTitle = appTitleFor(found.package, appMeta?.display_name);
          const overlays = takeOverlayState(winId);   // what the desktop's window already showed (lock prompt, on the phone, closed there)
          const saved = getSavedAppGeometry(found.package);

          if (found.app_lock_enabled != null) useWindowStore.getState().setAppLockEnabled(found.package, found.app_lock_enabled);
          useWindowStore.setState((s) => {
            if (s.windows.some((w) => w.id === winId)) return s;
            return {
              windows: [
                ...s.windows,
                {
                  id: found.window_id,
                  package: found.package,
                  title: displayTitle,
                  x: 0,
                  y: 0,
                  w: window.innerWidth,
                  h: window.innerHeight,
                  zIndex: 1,
                  minimized: false,
                  maximized: true,   // PiP'in kendi store'unda pencere tüm alanı kaplar (OS penceresinin durumu: usePipOsWindow)
                  focused: true,
                  fps: found.fps || 0,
                  frozen: found.frozen || false,
                  wsUrl: `/ws/video/${found.window_id}`,
                  deviceW: found.width,
                  deviceH: found.height,
                  dpi: null,
                  resolutionLocked: Boolean(saved?.resolutionLocked),
                  // Pencerenin kendi kayıtlı ayarları (görüntü ölçeği, DP kipi, başlık kipi) PiP'te de geçerli.
                  videoFitMode: saved?.videoFitMode,
                  dpiPolicy: saved?.dpiPolicy,
                  headerMode: saved?.headerMode,
                  overrides: saved?.overrides,
                  pinned: pinnedAtOpen,
                  handoffToPhone: Boolean(found.handoff_to_phone),
                  ...overlays,
                },
              ],
            };
          });
        }
      })
      .catch((err) => {
        console.error('[PipApp] Failed to fetch window details:', err);
      });
    load();
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [backendHealthy, winId, pinnedAtOpen]);

  useEffect(() => {
    if (!backendHealthy || !win) return;

    // Opening a PiP asks the phone for NOTHING: it shows the stream the DeX window had, and was made to fit it (pipInitialSize) — no
    // resize, no density change, no re-fit of the app. Only the user's own resize of this window (and, if needed, the window coming
    // back from the phone) asks for a size.
    // `onlyIfNeeded`: a LOOK at the size — asked only when the stream really does not fit the box.
    // Returns true when a request was made (a first frame of the new size is then on its way).
    // `notAgain`: skip when the target is exactly what was last asked for (the phone may answer a request smaller — its pixel ceiling — and
    // the stream then never "fits": looking again after every drag would ask the same thing twice).
    // `box` / `windowBox`: the picture area and the window box to size for (an edge drag sizes for its TARGET, before the window is there).
    const triggerPipResize = ({ onlyIfNeeded = false, notAgain = false, box: boxOverride = null, windowBox = null } = {}) => {
      const store = useWindowStore.getState();
      const current = store.windows.find((w) => w.id === winId);
      if (!current || current.resolutionLocked) return false;
      if (settings?.dynamic_resolution_enabled === false) return false;   // purely visual then: commitResize would ask nothing
      // The PiP webview has no main-window store: the window's own settings come from its persisted geometry.
      const own = settingsForWindow({ overrides: getSavedAppGeometry(win.package)?.overrides }, settings);
      const mode = own?.resolution_mode || 'dynamic_fix';
      // Same density policy as the desktop window (own policy > global setting): the PiP used to read only the global setting.
      const { customDpi, targetDp, phoneScale, autoDensity } = policyArgs(dpiPolicyOf(current, settings));
      // The stream is sized for the canvas VideoCanvas actually measured. Until it has measured, the box is worked out from THIS
      // window's own chrome (1 px border, 32 px header unless it overlays the picture) — never from the DeX window's 44 px title bar.
      const measured = current.canvasW > 0 && current.canvasH > 0;
      const box = boxOverride || (measured
        ? { w: current.canvasW, h: current.canvasH }
        : pipCanvasBox(window.innerWidth, window.innerHeight, frameRef.current));
      const target = targetDisplaySizeForMode(
        mode,
        customDpi,
        targetDp,
        windowBox?.w ?? window.innerWidth,
        windowBox?.h ?? window.innerHeight,
        box.w,
        box.h,
        false,
        false,
        phoneScale,
        autoDensity,
      );
      // The SAME rule the picture is drawn by: "fits" means it can be shown 1:1 in this box.
      if (onlyIfNeeded && pixelExactBox({ left: 0, top: 0, width: box.w, height: box.h }, devicePixelRatioSafe(), current.deviceW, current.deviceH)) {
        logger.trace(`[OpenDeX:PiP 🪟] win=${winId} stream ${current.deviceW}x${current.deviceH} already fits the box ${box.w}x${box.h} -> no request`);
        return false;
      }
      const asked = lastAskedRef.current;
      if (notAgain && target && asked && asked.w === target.w && asked.h === target.h && asked.dpi === target.dpi) return false;
      if (target) {
        lastAskedRef.current = { w: target.w, h: target.h, dpi: target.dpi };
        logger.trace(`[OpenDeX:PiP 🪟] win=${winId} window=${window.innerWidth}x${window.innerHeight} canvas=${current.canvasW || '?'}x${current.canvasH || '?'} -> target=${target.w}x${target.h}@${target.dpi}DPI`);
        store.commitResize(winId, target.w, target.h, target.dpi, { settings }).catch((e) => {
          console.warn('[PipApp] Dynamic resolution resize error:', e);
          lastAskedRef.current = null;   // it did not happen: the same size may be asked for again
          // No frame of the new size is coming: settle the pending transition now instead of letting its 5 s timeout fire.
          store.onNewResolutionFrameArrived(winId, { width: current.deviceW, height: current.deviceH, force: true });
        });
        return true;
      }
      return false;
    };

    // The edge drag ended (usePipResizeGhost): the window is still at its old box and the stream is asked for the picture area of the TARGET
    // box. The pending transition is DeX's own (setPendingResizeTransition → first frame → onNewResolutionFrameArrived): the window then
    // eases into the target and VideoCanvas stretches the picture along it.
    releaseRef.current = ({ from, to, box }) => {
      const store = useWindowStore.getState();
      const current = store.windows.find((w) => w.id === winId);
      if (!current || !(to?.w > 0 && to?.h > 0)) return false;
      store.setPendingResizeTransition(winId, { x: 0, y: 0, w: from.w, h: from.h }, { x: 0, y: 0, w: to.w, h: to.h }, {});
      const requested = triggerPipResize({ box: { w: to.w, h: to.h }, windowBox: box });
      // Nothing was asked (the stream fits, or resizing is off): there is no first frame to wait for — the picture just stretches.
      if (!requested) store.onNewResolutionFrameArrived(winId, { width: current.deviceW, height: current.deviceH, force: true });
      return true;
    };

    lookRef.current = () => triggerPipResize({ onlyIfNeeded: true });

    // Kenardan boyutlandırırken akış boyutu SADECE fare bırakılınca istenir: eli durdurup basılı tutmak "bitti" demek değildir (her duraksamada
    // yeniden boyutlandırma, telefondaki ekranı ve kodlayıcıyı boşuna oynatır). İşletim sisteminin boyutlandırma döngüsü sayfaya imleç
    // olayı vermez; düğmenin durumu kabuktan sorulur (isPrimaryButtonDown). Yeni bir resize olayı bekleyen yoklamayı iptal eder.
    let resizeTimeout;
    let alive = true;
    const settleThenCommit = async (startedAt, afterGhost = false) => {
      if (!alive) return;
      const early = performance.now() - startedAt < RELEASE_GIVE_UP_MS;
      if (early && (await isPrimaryButtonDown())) {
        if (alive) resizeTimeout = setTimeout(() => settleThenCommit(startedAt, afterGhost), RELEASE_POLL_MS);
        return;
      }
      if (!alive) return;
      // An edge drag: the ghost asks for the size on release (releaseRef) and holds the picture until its first frame. Waited out, not
      // dropped: a size Windows itself gives the window right after the release (edge snap) — or a ghost that could not ask — is then
      // looked at once more, and asked for only if the stream does not fit it (the ghost's own request already made it fit).
      if (ghostRef.current.isActive()) {
        if (early) resizeTimeout = setTimeout(() => settleThenCommit(startedAt, true), RELEASE_POLL_MS);
        return;
      }
      triggerPipResize({ onlyIfNeeded: afterGhost, notAgain: true });
    };
    // A resize event that changes nothing (the window settling in as it opens) is not the user resizing it.
    let size = `${window.innerWidth}x${window.innerHeight}`;
    const onResize = () => {
      const now = `${window.innerWidth}x${window.innerHeight}`;
      if (now === size) return;
      size = now;
      clearTimeout(resizeTimeout);
      const startedAt = performance.now();
      resizeTimeout = setTimeout(() => settleThenCommit(startedAt), RESIZE_SETTLE_MS);
    };

    window.addEventListener('resize', onResize);
    return () => {
      alive = false;
      releaseRef.current = null;
      clearTimeout(resizeTimeout);
      window.removeEventListener('resize', onResize);
    };
  }, [backendHealthy, winId, !!win, !!settings]);

  // Görev çubuğundaki önizleme kartı (ana pencere) bu penceresinin görüntüsünü göremez: kart açıkken küçük bir kare ister, PiP kendi
  // tuvalinden verir (pip/pipThumbnail.js) — PiP'teki pencerenin önizlemesi DeX'tekiyle aynı görünür.
  useEffect(() => {
    if (!backendHealthy) return undefined;
    return servePipThumbnails(winId, () => document.querySelector(`canvas[data-window-id="${CSS.escape(winId)}"]`));
  }, [backendHealthy, winId]);

  // The other half of usePipLifecycle: this window's app is no longer among the windows (and does not come back at once) — then the
  // picture here is of nothing. The main window closes this one; this is for when it could not.
  const hadWindow = useRef(false);
  const gone = hadWindow.current && !win;
  useEffect(() => { if (win) hadWindow.current = true; }, [win]);
  useEffect(() => {
    if (!gone) return undefined;
    const timer = setTimeout(() => closeThisTauriWindow(), GONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [gone]);

  const dropOver = useAppDrop(backendHealthy, winId);   // a file dragged onto this window goes to its app

  // The taskbar menu's "screenshot" of this window (its canvas lives in this webview).
  const titleRef = useRef('');
  titleRef.current = win?.title || '';
  // The event reaches every listener of its name: only the window it names answers.
  useEffect(() => listenShell(SCREENSHOT_EVENT, (id) => { if (id === winId) takeScreenshot(winId, titleRef.current); }), [winId]);

  // The first frame of the new size has arrived (the transition is animating), or the transition ended without one: the window settles.
  const resizeTrans = win?.pendingResizeTransition;
  const ghostPhase = ghost.phase;
  useEffect(() => {
    if (ghostPhase === 'wait' && (!resizeTrans || resizeTrans.isAnimating)) ghostRef.current.settle();
  }, [ghostPhase, !!resizeTrans, resizeTrans?.isAnimating]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Telefondan geri dönünce (kaplama kalkar) akış PiP'in kutusuna bir kez bakılır: telefon pencereyi ayrıldığı boyutta geri verir, çoğu zaman
  // uygun olduğundan hiçbir şey istenmez; PiP telefondayken boyutlandırıldıysa uygun boyut istenir.
  const onPhone = Boolean(win?.handoffToPhone);
  const wasOnPhoneRef = useRef(false);
  useEffect(() => {
    const returned = wasOnPhoneRef.current && !onPhone;
    wasOnPhoneRef.current = onPhone;
    if (!returned) return undefined;
    const timer = setTimeout(() => lookRef.current?.(), RETURN_LOOK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [onPhone]);

  // Kalıcı pencere ayarları iki yönde eşitlenir (pip/usePipStateSync.js): PiP'in Hub'ından ana pencereye, ana pencereden (tepsi
  // paneli, görev çubuğu) buraya. Gelen değişiklik için işletim sistemi penceresine düşen iş burada yapılır.
  usePipStateSync({
    winId,
    win,
    onRemote: (before, after) => {
      if (Boolean(before.pinned) !== Boolean(after.pinned)) os.setAlwaysOnTop(Boolean(after.pinned));
      // A density or lock chosen elsewhere was sized for the desktop's box: look once whether the stream fits THIS window.
      if (['dpiPolicy', 'overrides', 'resolutionLocked'].some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))) {
        setTimeout(() => lookRef.current?.(), RETURN_LOOK_DELAY_MS);
      }
    },
  });

  // Pencereyi masaüstüne geri götürür (Hub "Masaüstüne geri al"): ayarlar ana pencereye gitmiş olur, sonra PiP kapanır.
  const backToDesktop = async () => {
    if (win) await sendPipCommand({ winId, name: 'state', state: pickPipState(win) });
    invokeShell('show_desktop');   // DeX may be in the tray: "back to the desktop" brings it up
    await closeThisTauriWindow();
  };
  const sendToWorkspace = async () => {
    await sendPipCommand({ winId, name: 'send-to-workspace' });
    await closeThisTauriWindow();
  };
  // Başlıktaki ✕ ile AYNI kapanış (ana pencereye `close` komutu, sonra PiP kapanır) — Ctrl+W de bunu kullanır.
  const closeFromPip = async () => {
    const delivered = await sendPipCommand({ winId, name: 'close' });
    if (!delivered) useWindowStore.getState().closeWindow(winId, 'shortcut:pip');
    await closeThisTauriWindow();
  };
  // Kısayollar: ana penceredeki kısayol katmanı bu webview'da yok (pip/usePipShortcuts.js).
  usePipShortcuts({ win, os, onClose: closeFromPip, onSendToWorkspace: sendToWorkspace });

  const chrome = usePipChrome({ winId, win, os, effectiveSettings, hub: { onPip: backToDesktop, onSend: sendToWorkspace } });
  frameRef.current = { headerOverlay: chrome.headerOverlay, chromeless: chrome.chromeless };

  if (!backendHealthy) {
    return <PipBooting os={os}><BootSplash onReady={() => setBackendHealthy(true)} /></PipBooting>;
  }

  if (!win) {
    return <PipWaiting os={os} />;
  }

  return (
    <PipFrame {...chrome.frameProps} onResizeStart={ghost.begin} onResizePrepare={ghost.prepare}>
      {/* Keskinleştirme çekirdekleri BU belgede de olmalı (PiP ayrı bir webview): yoksa `url(#dex-sharpen-…)` sessizce yok sayılır. */}
      <SharpenFilters />
      <div ref={contentRef} className="relative min-h-0 flex-1 overflow-hidden">
        <div className="absolute inset-0">
          <VideoCanvas win={win} />
        </div>
      </div>
      {/* Bu webview'un kendi bildirimleri (tuş düzeni açıldı, sayfa yenilendi, bağlantı koptu...) kimseye görünmezdi. */}
      <Toasts />
      <DropHint over={dropOver} />
      <CaptureLayer winId={winId} />
    </PipFrame>
  );
}
