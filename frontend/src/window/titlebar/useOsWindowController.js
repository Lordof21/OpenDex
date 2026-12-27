// Native/PiP OS-window lifecycle for a panel that has "popped out" of the
// main OpenDeX window (documentPictureInPicture, a Tauri WebviewWindow, or a
// plain window.open() popup). Split out of TitleBar.jsx — pure control-flow,
// no JSX: every window-chrome action (minimize/maximize/fullscreen/close/
// handoff/pin) has to branch on whichever of those three PiP hosts (if any)
// currently owns the panel before falling back to the normal in-app window.

import { useShallow } from 'zustand/react/shallow';
import { toggleMaximizeOf } from '../pip/usePipOsWindow.js';
import { useWindowStore, isHeaderHidden, pipInnerSizeFor } from '../windowStore.js';
import { devicePixelRatioSafe, mirrorCanvasSize } from '../windowMath/index.js';
import { getSettings } from '../../settings/settingsApi.js';
import { useSystemStore } from '../../state/systemStore.js';
import { t } from '../../i18n/index.js';
import { logger } from '../../lib/logger.js';
import { identifyAppWindow } from '../../links/appLinks.js';
import { isFilesWindow } from '../filesWindow.js';
import { isUpdatesWindow } from '../updatesWindow.js';
import { isTauriHost, sendPipCommand } from '../pip/pipBridge.js';
import { stashOverlayState } from '../pip/pipOverlayState.js';

/** Tauri PiP penceresinin kendisini kapatır (PiP'in içinden çağrılır). */
export function closeThisTauriWindow() {
  return import('@tauri-apps/api/webviewWindow')
    .then((m) => m.getCurrentWebviewWindow().close())
    .catch(() => window.close());
}

/** The size of the frame the decoder last drew (the truth), else the size the window was opened or resized to. */
function streamSizeOf(win) {
  const canvas = document.querySelector(`canvas[data-window-id="${CSS.escape(win.id)}"]`);
  // 300×150 is a canvas nothing has been drawn on yet.
  return canvas && !(canvas.width === 300 && canvas.height === 150) && canvas.width > 0
    ? { w: canvas.width, h: canvas.height }
    : { w: win.deviceW, h: win.deviceH };
}

/**
 * Size of a new PiP window: its canvas shows the picture the DeX window shows, pixel for pixel (windowMath.mirrorCanvasSize), plus
 * the PiP's own chrome — nothing is asked of the phone when the window changes hands. Falls back to the window's own size when
 * neither the canvas nor the stream is known, and never beyond the screen (a bigger window could not be placed anyway).
 */
export async function pipInitialSize(win) {
  const fallback = { w: win.w || 480, h: win.h || 780 };
  const canvas = mirrorCanvasSize({ w: win.canvasW, h: win.canvasH }, streamSizeOf(win), devicePixelRatioSafe());
  if (!canvas) return fallback;
  let settings = null;
  try { settings = await getSettings(); } catch { /* the global setting only decides whether the header overlays the picture */ }
  const headerOverlay = isHeaderHidden({ ...win, maximized: false, fullscreen: false }, settings);
  const size = pipInnerSizeFor(canvas.w, canvas.h, { headerOverlay });
  const screenW = window.screen?.availWidth || Infinity;
  const screenH = window.screen?.availHeight || Infinity;
  return { w: Math.min(size.w, screenW), h: Math.min(size.h, screenH) };
}

export function useOsWindowController({ win, pipWindow, setPipWindow }) {
  const { minimizeWindow, toggleMaximize, toggleFullscreen, closeWindow, togglePinWindow } = useWindowStore(useShallow((s) => ({ minimizeWindow: s.minimizeWindow, toggleMaximize: s.toggleMaximize, toggleFullscreen: s.toggleFullscreen, closeWindow: s.closeWindow, togglePinWindow: s.togglePinWindow })));

  /** `placement` ({ x, y, focus }): where a Tauri PiP opens (screen, CSS px) — default: centred and focused. */
  const setupOsWindow = async (isPinned, placement) => {
    let newPip;
    const isTauri = isTauriHost();

    if (!isTauri && 'documentPictureInPicture' in window && typeof window.documentPictureInPicture?.requestWindow === 'function') {
      try {
        newPip = await window.documentPictureInPicture.requestWindow({
          width: win.w || 480,
          height: win.h || 780,
        });
      } catch (e) {
        logger.warn('oswindow', 'documentPictureInPicture açılamadı', e);
      }
    }

    if (!newPip) {
      if (isTauri) {
        try {
          const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
          // OpenDeX's own apps have no phone picture: their page is themselves (window/OwnAppRoot.jsx), at their own size.
          const own = isFilesWindow(win) || isUpdatesWindow(win);
          const size = own ? { w: win.w || 960, h: win.h || 640 } : await pipInitialSize(win);
          if (!own) stashOverlayState(win);   // the lock prompt / phone / closed overlays it already has: the PiP takes them once, at the start
          newPip = new WebviewWindow(`os-window-${win.id}`, {
            url: own
              ? `/?app=${win.kind}&win=${encodeURIComponent(win.id)}`
              : `/?pip=${encodeURIComponent(win.id)}&pin=${isPinned ? 1 : 0}`,
            title: win.title || 'OpenDex Window',
            width: size.w,
            height: size.h,
            minWidth: own ? 520 : 280,
            minHeight: own ? 360 : 200,
            alwaysOnTop: isPinned,
            // Çerçeve bizim: işletim sisteminin başlık çubuğu yok; küçült/büyüt/kapat, sürükleme ve kenardan boyutlandırma
            // PipApp'in kendi başlığı + tutamaçlarıyla (window/pip/) gelir. Gölge ve Windows'un kenara yapıştırması korunur.
            decorations: false,
            shadow: true,
            ...(placement ? { x: placement.x, y: placement.y, focus: placement.focus !== false } : { center: true }),
          });

          newPip.once('tauri://created', () => identifyAppWindow(win.id, win.package, win.title));
          newPip.once('tauri://destroyed', () => {
            setPipWindow(null);
          });
          // It was not made: the desktop's window must not stay hidden behind one that does not exist.
          newPip.once('tauri://error', (event) => {
            logger.error('oswindow', 'Tauri penceresi oluşturulamadı', event?.payload);
            setPipWindow(null);
            useSystemStore.getState().pushToast?.(t('desktop.pencere_acilamadi'), { tone: 'error', title: win.title });
          });
          newPip.document = null;
        } catch (e) {
          logger.error('oswindow', 'Tauri penceresi oluşturulamadı', e);
        }
      } else {
        try {
          newPip = window.open('about:blank', `os-window-${win.id}`, `popup=yes,width=${win.w || 480},height=${win.h || 780}`);
        } catch (e) {
          logger.error('oswindow', 'window.open başarısız', e);
        }
      }
    }

    if (!newPip) return;

    if (!isTauri && newPip.document) {
      [...document.styleSheets].forEach((styleSheet) => {
        try {
          const cssRules = [...styleSheet.cssRules].map((rule) => rule.cssText).join('');
          const style = document.createElement('style');
          style.textContent = cssRules;
          newPip.document.head.appendChild(style);
        } catch {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.type = styleSheet.type;
          link.media = styleSheet.media;
          link.href = styleSheet.href;
          newPip.document.head.appendChild(link);
        }
      });

      newPip.document.body.style.margin = '0';
      newPip.document.body.style.padding = '0';
      newPip.document.body.style.overflow = 'hidden';
      newPip.document.body.style.width = '100vw';
      newPip.document.body.style.height = '100vh';
      newPip.document.body.style.backgroundColor = '#000';
      newPip.document.body.style.userSelect = 'none';
      newPip.document.body.style.webkitUserSelect = 'none';
      newPip.document.body.style.touchAction = 'none';
      newPip.document.addEventListener('dragstart', (e) => e.preventDefault());
      newPip.document.addEventListener('selectstart', (e) => e.preventDefault());
    }

    setPipWindow(newPip);
  };

  const togglePip = async () => {
    if (pipWindow) {
      try {
        pipWindow.close();
      } catch (e) {
        logger.warn('oswindow', 'pipWindow.close hatası', e);
      }
      setPipWindow(null);
      return;
    }
    await setupOsWindow(win.pinned);
  };

  /** Opens the window's own OS window (does nothing when it has one). */
  const popOut = async (placement) => {
    if (!pipWindow) await setupOsWindow(win.pinned, placement);
  };

  const handlePinToggle = async () => {
    const newPinned = !win.pinned;
    togglePinWindow(win.id);
    if (pipWindow) {
      if (typeof pipWindow.setAlwaysOnTop === 'function') {
        try {
          await pipWindow.setAlwaysOnTop(newPinned);
          return;
        } catch (e) {
          logger.warn('oswindow', 'setAlwaysOnTop hatası', e);
        }
      }
      if (pipWindow === window && isTauriHost()) {
        try {
          const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
          await getCurrentWebviewWindow().setAlwaysOnTop(newPinned);
          return;
        } catch (e) {
          logger.warn('oswindow', 'getCurrentWebviewWindow.setAlwaysOnTop hatası', e);
        }
      }
      try {
        pipWindow.close();
      } catch {}
      await setupOsWindow(newPinned);
    }
  };

  const handleMinimize = () => {
    if (pipWindow) {
      if (pipWindow === window && isTauriHost()) {
        import('@tauri-apps/api/webviewWindow').then((m) => m.getCurrentWebviewWindow().minimize()).catch(logger.swallow('oswindow', 'Tauri pencere işlemi'));
        return;
      }
      try { pipWindow.close(); } catch {}
      setPipWindow(null);
    }
    minimizeWindow(win.id);
  };

  const handleMaximize = () => {
    if (pipWindow) {
      if (pipWindow === window && isTauriHost()) {
        import('@tauri-apps/api/webviewWindow').then((m) => toggleMaximizeOf(m.getCurrentWebviewWindow())).catch(logger.swallow('oswindow', 'Tauri pencere işlemi'));
        return;
      }
      if (pipWindow.outerWidth === window.screen.availWidth) {
        pipWindow.resizeTo(win.w || 480, win.h || 780);
      } else {
        pipWindow.moveTo(0, 0);
        pipWindow.resizeTo(window.screen.availWidth, window.screen.availHeight);
      }
    } else {
      toggleMaximize(win.id);
    }
  };

  const handleFullscreen = () => {
    if (pipWindow) {
      if (!pipWindow.document.fullscreenElement) {
        pipWindow.document.body.requestFullscreen().catch(logger.swallow('oswindow', 'Tauri pencere işlemi'));
      } else {
        pipWindow.document.exitFullscreen().catch(logger.swallow('oswindow', 'Tauri pencere işlemi'));
      }
      toggleFullscreen(win.id);
    } else {
      toggleFullscreen(win.id);
    }
  };

  // PiP penceresinin İÇİNDEN: eylemi ana pencereye yollar (DeX'teki tıklamayla aynı yoldan çalışsın), sonra PiP'i kapatır. Ana pencereye
  // ulaşılamazsa (köprü yok) eski yerel yola düşer.
  const runFromPipWebview = async (command, localFallback) => {
    const delivered = await sendPipCommand({ winId: win.id, ...command });
    if (!delivered) localFallback();
    await closeThisTauriWindow();
  };

  const handleClose = () => {
    if (pipWindow === window && isTauriHost()) {
      runFromPipWebview({ name: 'close' }, () => closeWindow(win.id, 'titlebar:pip'));
      return;
    }
    if (pipWindow) {
      try { pipWindow.close(); } catch {}
      setPipWindow(null);
    }
    closeWindow(win.id, 'titlebar');
  };

  /** `windowing` ('fullscreen' | 'freeform'): bu aktarımın kipi (başlık menüsü); düğme tıklaması olay nesnesi verir → varsayılan. */
  const handleHandoffToPhone = (windowing) => {
    // DeX-içi kırpma penceresinde aktarılan şey kaynak Workspace görevidir.
    const target = win.sourceTaskId || win.id;
    const mode = windowing === 'fullscreen' || windowing === 'freeform' ? windowing : undefined;
    const handoffHere = () => {
      if (mode) useWindowStore.getState().handoffWindowToPhone(target, mode);
      else useWindowStore.getState().handoffWindowToPhone(target);
    };
    if (pipWindow === window && isTauriHost()) {
      // PiP penceresi KAPANMAZ: aktarım burada (PiP'in kendi store'unda) başlar, backend'in `app_handoff_to_phone` olayı da bu webview'a
      // gelir; "telefonda — geri al" kaplaması PiP'in içinde kalır ve oradan geri alınır (DeX'teki pencere gibi). Eskiden komut ana
      // pencereye gidip PiP kapanıyordu: kullanıcı kaplamayı hiç görmüyordu.
      handoffHere();
      return;
    }
    if (pipWindow) {
      try { pipWindow.close(); } catch {}
      setPipWindow(null);
    }
    handoffHere();
  };

  return {
    togglePip,
    popOut,
    handlePinToggle,
    handleMinimize,
    handleMaximize,
    handleFullscreen,
    handleClose,
    handleHandoffToPhone,
  };
}
