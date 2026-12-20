// The frame of a frameless Tauri PiP: border, the header (a row of its own, or — in full screen / hover mode — over the picture, coming down
// only when the cursor hits the top edge fast: useFastEdgeReveal), the picture, the Hub and the edge grips. The stream PiP (PipApp) and the
// Workspace PiP (WorkspacePipApp) wear the same frame, so the header's height, its hover behaviour and its resize handles are the same.

import React, { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Minus, X } from 'lucide-react';
import { useFastEdgeReveal } from './useFastEdgeReveal.js';
import { closeThisTauriWindow } from '../titlebar/useOsWindowController.js';
import { WindowControl } from '../../ui/IconButton.jsx';
import HubPanel from '../titlebar/HubPanel.jsx';
import PipResizeGrips from './PipResizeGrips.jsx';
import { pipBorderClass } from './pipBorder.js';
import { PIP_HEADER_H_PX } from '../windowMath/index.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

/**
 * The way out of a PiP that has nothing to show yet: the boot splash and the "waiting for the window" screen have no header of their own (it
 * belongs to the frame, which needs the window), so a PiP that never got its window was a frameless rectangle that could be neither moved nor
 * closed. This is a bare header — drag, minimise, close — that comes down on a fast move to the top edge (as the real one does) and also
 * when the cursor simply rests on the top edge, since nothing here has a bar of its own to be mistaken for.
 */
export function PipEscapeHeader({ os }) {
  const revealed = useFastEdgeReveal({ enabled: true });
  const [resting, setResting] = useState(false);
  const down = revealed || resting;
  return (
    <>
      <div className="absolute inset-x-0 top-0 z-[150] h-2" onPointerEnter={() => setResting(true)} />
      <div
        data-pip-escape-header=""
        className={cn(
          'absolute inset-x-0 top-0 z-[151] flex h-9 items-center gap-1 bg-frame/95 px-2 transition-transform duration-150 ease-out',
          down ? 'translate-y-0' : 'pointer-events-none -translate-y-full',
        )}
        onPointerLeave={() => setResting(false)}
      >
        <div className="h-full flex-1" onPointerDown={(event) => { if (event.button === 0) os?.startDragging?.(); }} />
        <WindowControl compact label={t('common.simge_durumuna_kucult')} onClick={() => os?.minimize?.()}>
          <Minus className="size-3.5" />
        </WindowControl>
        <WindowControl compact destructive label={t('common.kapat')} onClick={() => closeThisTauriWindow()}>
          <X className="size-3.5" />
        </WindowControl>
      </div>
    </>
  );
}

/** Until the window is known in this webview. */
export function PipWaiting({ os }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-video-backdrop text-scrim-foreground/60 text-sm">
      {t('window.baglanti_bekleniyor')}
      <PipEscapeHeader os={os} />
    </div>
  );
}

/** The boot splash of a PiP with the same way out (the splash is shared with the main window, which has its own chrome). */
export function PipBooting({ os, children }) {
  return (
    <div className="relative h-full w-full overflow-hidden">
      {children}
      <PipEscapeHeader os={os} />
    </div>
  );
}

/**
 * @param os              usePipOsWindow()
 * @param headerOverlay   the header floats over the picture instead of taking a row
 * @param headerRevealed  (overlay only) the header is down right now
 * @param titleBar        the rendered <TitleBar>
 * @param hub             useWindowHub() result (the Hub panel is drawn here)
 * @param onResizeStart   (direction, event) => void — an edge grip was pressed (usePipResizeGhost.begin); defaults to the OS resize
 * @param onResizePrepare () => void — the cursor reached an edge (usePipResizeGhost.prepare)
 */
export default function PipFrame({ os, headerOverlay, headerRevealed, titleBar, hub, onResizeStart, onResizePrepare, children }) {
  return (
    <div
      className={cn(
        'relative flex h-full w-full flex-col overflow-hidden bg-video-backdrop',
        pipBorderClass(os),
      )}
    >
      {/* ONE place in the tree for the header, whether it is a row or floats over the picture: moving it between two places in the tree
          remounted the <TitleBar> every time the window went full screen / maximized (its open menus and measurements were lost, and what
          it had told this frame — "a menu hangs below me" — stayed told). Only the classes change. */}
      <div
        className={headerOverlay ? 'absolute inset-x-0 top-0 z-[150]' : 'relative shrink-0'}
        data-pip-fullscreen-header={headerOverlay ? '' : undefined}
      >
        <div
          className={cn(
            headerOverlay && 'absolute inset-x-0 top-0 transition-transform duration-150 ease-out',
            // Keyboard focus (not a mouse click: the button just pressed keeps focus, and that used to hold the header down for good).
            headerOverlay && 'has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:translate-y-0',
            headerOverlay && (headerRevealed ? 'translate-y-0' : 'pointer-events-none -translate-y-full'),
          )}
        >
          {titleBar}
        </div>
      </div>

      {children}

      <AnimatePresence>{hub.hubOpen && <HubPanel {...hub.panelProps} headerHeight={PIP_HEADER_H_PX} />}</AnimatePresence>

      <PipResizeGrips onResize={onResizeStart || os.startResize} onPrepare={onResizePrepare} disabled={os.maximized || os.fullscreen} />
    </div>
  );
}
