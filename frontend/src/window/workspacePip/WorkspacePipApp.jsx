// Tauri WebviewWindow ev sahibi için giriş noktası (`/?wspip=<taskWindowId>`): bir Workspace görevinin ayrı pencerede görünümü.
// Akış PiP'iyle (PipApp) AYNI çerçeveyi giyer — başlık yüksekliği, hover'da inen başlık (üst kenara hızlı çarpınca), büyüt düğmesine gelince
// açılan yerleşim menüsü, kenardan boyutlandırma — ama Workspace'in kendi Hub'ı ve eylemleri vardır: pencere kırpma penceresidir
// (kind: workspace-crop), yani Hub'da akış/ekran eylemleri yok, Geri / ses / telefona aktar kaynak görevin üstünde çalışır.
//
// Bu webview ana pencerenin store'unu görmez: kırpma penceresi burada, kendi store'unda kurulur (görev bilgisi GET /api/windows + olay akışı).

import { useEffect, useRef, useState } from 'react';
import BootSplash from '../../startup/BootSplash.jsx';
import Toasts from '../../ui/Toasts.jsx';
import PipFrame, { PipBooting, PipWaiting } from '../pip/PipFrame.jsx';
import { closeThisTauriWindow } from '../titlebar/useOsWindowController.js';
import { usePipChrome } from '../pip/usePipChrome.jsx';
import { usePipOsWindow } from '../pip/usePipOsWindow.js';
import { usePipResizeGhost } from '../pip/usePipResizeGhost.js';
import { usePipShortcuts } from '../pip/usePipShortcuts.js';
import { useWindowStore } from '../windowStore.js';
import { buildCropWindow, cropWindowId } from '../cropWindow.js';
import { useLiveSettings } from '../../settings/liveSettings.js';
import WorkspaceTaskPipView from './WorkspaceTaskPipView.jsx';
import { useWorkspaceTaskFeed } from './useWorkspaceTaskFeed.js';

const noop = () => {};

function WorkspacePipShell({ taskWindowId }) {
  const winId = cropWindowId(taskWindowId);
  const feed = useWorkspaceTaskFeed(taskWindowId);
  const { task } = feed;
  const win = useWindowStore((s) => s.windows.find((w) => w.id === winId));
  const effectiveSettings = useLiveSettings(true);
  const os = usePipOsWindow();
  const contentRef = useRef(null);
  const ghost = usePipResizeGhost({ os, contentRef });   // no onRelease: the window settles at once, the crop-resize hook measures the new box

  // The crop window of THIS webview's store: it only carries the state the header and the Hub read (title, pin, header mode).
  useEffect(() => {
    if (!task || win) return;
    const base = buildCropWindow({ task, zIndex: 1, position: { x: 0, y: 0 }, settings: effectiveSettings });
    useWindowStore.setState((s) => (s.windows.some((w) => w.id === winId) ? s : {
      windows: [...s.windows, {
        ...base, x: 0, y: 0, w: window.innerWidth, h: window.innerHeight,
        maximized: true,   // fills the OS window (the OS window's own state: usePipOsWindow)
        pinned: true,      // the host opens it always on top
      }],
    }));
  }, [task, win, winId, effectiveSettings]);

  const closeSelf = () => { closeThisTauriWindow(); };
  usePipShortcuts({ win, os, onClose: closeSelf, onSendToWorkspace: noop });
  const chrome = usePipChrome({ winId, win, os, effectiveSettings, title: task?.title });

  if (!chrome.frameProps) {
    return <PipWaiting os={os} />;
  }

  return (
    <PipFrame
      {...chrome.frameProps}
      onResizeStart={ghost.begin}
      onResizePrepare={ghost.prepare}
    >
      {/* While an edge is dragged the window keeps its box and a dashed ghost window shows the new one; on release the window eases into
          it and the crop-resize hook asks the task for the size of this box. */}
      <div ref={contentRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        <WorkspaceTaskPipView taskWindowId={taskWindowId} feed={feed} onRequestClose={closeSelf} />
      </div>
      <Toasts />
    </PipFrame>
  );
}

/** The splash with a way out: until the backend answers there is no frame, so no header (see PipEscapeHeader). */
function BootingPip({ onReady }) {
  const os = usePipOsWindow();
  return <PipBooting os={os}><BootSplash onReady={onReady} /></PipBooting>;
}

export default function WorkspacePipApp({ taskWindowId }) {
  const [backendHealthy, setBackendHealthy] = useState(false);
  if (!backendHealthy) {
    return <BootingPip onReady={() => setBackendHealthy(true)} />;
  }
  return <WorkspacePipShell taskWindowId={taskWindowId} />;
}
