// The panel — a real OS-style window drawn inside the single native window
//.
//
// Performance contract: dragging writes transform: translate3d() straight to
// the DOM node during pointermove (GPU-only, zero React re-renders, zero
// layout) and commits to the store once on release. Sideways/downward
// dragging is unclamped — panels may leave the screen like real windows —
// except the top edge, which is clamped (Windows-like: the title bar can
// reach y=0 but never go above it, so it never becomes unreachable).

import { useShallow } from 'zustand/react/shallow';
import { useRef, useEffect, useState, useCallback, forwardRef, useImperativeHandle } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { isFilesWindow } from '../filesWindow.js';
import { isUpdatesWindow } from '../updatesWindow.js';
import ResizeHandle from '../ResizeHandle.jsx';
import HubPanel from '../titlebar/HubPanel.jsx';
import CaptureLayer from '../CaptureLayer.jsx';
import { useOsWindowController } from '../titlebar/useOsWindowController.js';
import { useWindowHub } from '../titlebar/useWindowHub.js';
import { usePipHost } from '../pip/usePipHost.js';
import { isHeaderHidden, useWindowStore } from '../windowStore.js';
import { useLiveSettings } from '../../settings/liveSettings.js';
import { subscribeToBackendEvents } from '../../events/eventStream.js';
import { windowStackZ } from '../../ui/zIndex.js';
import { inTauri } from '../../lib/isTauri.js';
import FrameBody from './FrameBody.jsx';
import ResizeGhost from './ResizeGhost.jsx';
import { frameMotion } from './frameMotion.js';
import { useHeaderReveal } from './useHeaderReveal.js';
import { usePipLifecycle } from './usePipLifecycle.js';
import { useResizePreview } from './useResizePreview.js';
import { useWindowAutoResize } from './useWindowAutoResize.js';
import { useWindowDrag } from './useWindowDrag.js';

export const WindowFrame = forwardRef(function WindowFrame({ win, settings }, forwardedRef) {
  const {
    focusWindow,
    dragWindow,
    toggleFullscreen,
    togglePinWindow,
    dragRestoreWindow,
  } = useWindowStore(useShallow((s) => ({ focusWindow: s.focusWindow, dragWindow: s.dragWindow, toggleFullscreen: s.toggleFullscreen, togglePinWindow: s.togglePinWindow, dragRestoreWindow: s.dragRestoreWindow })));

  const frameRef = useRef(null);
  useImperativeHandle(forwardedRef, () => frameRef.current);
  const dragRef = useRef(null);
  const previewRef = useRef(null);
  const previewLabelRef = useRef(null);
  const previewCtxRef = useRef({ win, settings: null });

  const [pipWindow, setPipWindow] = useState(null);
  const osWindowController = useOsWindowController({ win, pipWindow, setPipWindow });
  // PiP'ten gelen "aktar / Workspace'e gönder / kapat" komutları bu penceredeki tıklamayla aynı yoldan çalışır (pip/usePipHost.js).
  // Komut pencereyi masaüstüne döndürmüyorsa, PiP kapanırken "masaüstüne dönüş" yeniden boyutlaması atlanır.
  const pipLeavingRef = useRef(false);
  const markPipLeaving = useCallback(() => { pipLeavingRef.current = true; }, []);
  usePipHost({ win, pipWindow, onLeaving: markPipLeaving });
  // "Open in its own window" asked from outside this frame (the tray panel, flyout/desktopHost.js). The value says where.
  useEffect(() => {
    const placement = win.popOutRequested;
    if (!placement) return;
    useWindowStore.setState((s) => ({ windows: s.windows.map((w) => (w.id === win.id ? { ...w, popOutRequested: false } : w)) }));
    osWindowController.popOut(placement === true ? undefined : placement);
  }, [win.popOutRequested]);
  // Just back from its own OS window: the frame is being fitted to the picture, so no size is asked for meanwhile.
  const returnedRef = useRef(false);
  const liveSettings = useLiveSettings();
  const [isTargetHighlighted, setIsTargetHighlighted] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1920,
    h: typeof window !== 'undefined' ? window.innerHeight : 1080,
  }));

  // Track state changes to trigger smooth spring settling
  const prevMaximizedRef = useRef(win.maximized);
  const prevSnapZoneRef = useRef(win.snapZone);
  const prevFullscreenRef = useRef(win.fullscreen);
  const prevPendingRef = useRef(win.pendingResizeTransition);

  useEffect(() => {
    if (
      prevMaximizedRef.current !== win.maximized ||
      prevSnapZoneRef.current !== win.snapZone ||
      prevFullscreenRef.current !== win.fullscreen
    ) {
      prevMaximizedRef.current = win.maximized;
      prevSnapZoneRef.current = win.snapZone;
      prevFullscreenRef.current = win.fullscreen;
      if (!isDragging) {
        setIsSettling(true);
      }
    }
  }, [win.maximized, win.snapZone, win.fullscreen, isDragging]);

  // When new frame arrives from decoder or animation begins, trigger spring settling!
  useEffect(() => {
    if (
      (!prevPendingRef.current?.isAnimating && win.pendingResizeTransition?.isAnimating) ||
      (prevPendingRef.current?.isAwaitingFirstFrame && !win.pendingResizeTransition?.isAwaitingFirstFrame)
    ) {
      setIsSettling(true);
    }
    prevPendingRef.current = win.pendingResizeTransition;
  }, [win.pendingResizeTransition]);

  useEffect(() => {
    const handleWinResize = () => {
      setViewportSize({
        w: window.innerWidth,
        h: window.innerHeight,
      });
    };
    window.addEventListener('resize', handleWinResize);
    return () => window.removeEventListener('resize', handleWinResize);
  }, []);

  useEffect(() => {
    const handleHighlight = (e) => {
      if (e.detail?.id === win.id) {
        setIsTargetHighlighted(true);
        setTimeout(() => setIsTargetHighlighted(false), 1200);
      }
    };
    window.addEventListener('opendex:highlight-window', handleHighlight);
    return () => window.removeEventListener('opendex:highlight-window', handleHighlight);
  }, [win.id]);

  usePipLifecycle({ win, settings, pipWindow, setPipWindow, pipLeavingRef, returnedRef });
  useWindowAutoResize({ win, settings, liveSettings, frameRef, pipWindow, isResizing, isDragging, returnedRef });
  const onDragStart = useWindowDrag({
    win, pipWindow, frameRef, dragRef, focusWindow, dragWindow, dragRestoreWindow, setIsDragging, setIsSettling,
  });
  const [isHeaderHovered, setIsHeaderHovered] = useState(false);
  const { previewText, handleResizeStart, handleResizeMove, handleResizeEnd } = useResizePreview({
    win, previewRef, previewLabelRef, previewCtxRef, setIsResizing, setIsSettling, setIsHeaderHovered,
  });

  const isPip = !!pipWindow;
  // Dosyalar penceresi OpenDeX'in kendi aracıdır: odaktayken sabitlenmiş (pinli) bir videonun da önüne çıkar (windowStackZ).
  const effectiveZIndex = windowStackZ({
    z: win.zIndex,
    fullscreen: win.fullscreen,
    pinned: win.pinned,
    focused: win.focused,
    raisedWhenFocused: isFilesWindow(win) || isUpdatesWindow(win),
  });

  const {
    isAwaitingFrame, pendingFrom, pendingTo, awaitingBox, targetGeometry, windowTransition, motionStyle,
  } = frameMotion({ win, isPip, viewportSize, isDragging, isSettling, effectiveZIndex });
  const showGhostPreview = isResizing || Boolean(awaitingBox?.ghost);

  const effectiveSettings = liveSettings || settings;
  previewCtxRef.current = { win, settings: effectiveSettings };
  // Hub: durum + eylemler tek yerde (titlebar/useWindowHub.js); Tauri PiP penceresi de aynı kancayı kullanır.
  const hub = useWindowHub({
    win,
    effectiveSettings,
    pipOpen: Boolean(pipWindow),
    onPip: osWindowController.togglePip,
    onFullscreen: () => toggleFullscreen(win.id),
    onAlwaysOnTop: () => togglePinWindow(win.id),
  });
  const hubOpen = hub.hubOpen;
  // Four fingers on the phone app's pad: down into the small window, up back to the desktop, and there to full size.
  const onPadShortcut = useRef(null);
  onPadShortcut.current = (act) => {
    if (act === 'smaller' ? !pipWindow : pipWindow) osWindowController.togglePip();
    else if (act === 'larger') osWindowController.handleMaximize();
  };
  useEffect(() => subscribeToBackendEvents(({ type, payload }) => {
    if (type === 'pad_shortcut' && payload?.window_id === win.id) onPadShortcut.current(payload.act);
  }), [win.id]);
  // Başlık gizli mi? TEK karar fonksiyonu (windowModel.isHeaderHidden): geometri hesapları da aynısını kullanır.
  const shouldAutoHideHeader = isHeaderHidden(win, effectiveSettings);
  // The header state the box was sized for is noted once, when the window first knows the settings: a later change of it (per window or
  // the global setting) is then seen by the store (geometrySlice.reconcileHeaderBoxes) and the window grows around the picture.
  useEffect(() => {
    if (!effectiveSettings || win.headerHiddenApplied !== undefined) return;
    useWindowStore.getState().setLocalGeometry(win.id, {
      headerHiddenApplied: isHeaderHidden({ ...win, maximized: false, fullscreen: false }, effectiveSettings),
    });
  }, [effectiveSettings, win.headerHiddenApplied]);   // eslint-disable-line react-hooks/exhaustive-deps
  const { headerBoxRef, handleHeaderMouseEnter, handleHeaderMouseLeave } = useHeaderReveal({
    win, frameRef, dragRef, isResizing, isDragging, isHeaderHovered, setIsHeaderHovered, shouldAutoHideHeader,
  });

  const content = (
    <motion.section
      ref={frameRef}
      role="dialog"
      aria-label={win.title}
      data-window-frame-id={win.id}
      initial={false}
      animate={targetGeometry}
      transition={windowTransition}
      onAnimationComplete={() => setIsSettling(false)}
      style={motionStyle}
      className={`group/window flex flex-col bg-card transition-[border-color,box-shadow,opacity] duration-200
        ${isPip || win.fullscreen ? 'fixed z-windowFullscreen border-0 rounded-none shadow-none' : win.maximized ? 'absolute border-0 rounded-none shadow-none ring-0' : 'absolute rounded-window'}
        ${
          isPip || win.fullscreen || win.maximized 
            ? ''
            : win.focused
              ? 'border border-frame-border ring-1 ring-ring/30 shadow-window'
              : 'border border-frame-border/80 shadow-window opacity-[0.98] hover:opacity-100'
        } ${isTargetHighlighted ? '!border-primary !ring-2 !ring-primary/60 !shadow-window transition-all duration-200' : ''}`}
      onPointerDown={() => {
        focusWindow(win.id);
      }}
    >
      {/* Dashed Ghost Resize Preview Box with live dimension badge */}
      {!win.maximized && !win.fullscreen && !isPip && (
        <ResizeGhost
          {...{ win, previewRef, previewLabelRef, previewText, showGhostPreview, isAwaitingFrame, pendingFrom, pendingTo }}
        />
      )}

      {/* Main Window Frame Content */}
      <FrameBody
        {...{ win, isPip, pipWindow, setPipWindow, frameRef, onDragStart, hub, osWindowController, shouldAutoHideHeader, isResizing,
          isHeaderHovered, headerBoxRef, handleHeaderMouseEnter, handleHeaderMouseLeave }}
      />

      {/* Hub Panel Flyout - Mounted at Window Level (overlaying content cleanly) */}
      <AnimatePresence>
        {hubOpen && <HubPanel {...hub.panelProps} />}
      </AnimatePresence>

      {/* Capture: choosing a part of the picture, the frame while a part is recorded, and what was just captured. */}
      <CaptureLayer winId={win.id} />

      {/* Edge & Corner Resize Grips */}
      {!win.maximized && !win.fullscreen && !isPip && (
        <ResizeHandle
          win={win}
          isHeaderOpen={isHeaderHovered}
          onResizingChange={setIsResizing}
          onResizeStart={handleResizeStart}
          onResizeMove={handleResizeMove}
          onResizeEnd={handleResizeEnd}
        />
      )}
    </motion.section>
  );

  if (pipWindow) {
    if (inTauri()) {
      return null;
    }
    return createPortal(content, pipWindow.document.body);
  }

  return content;
});

export default WindowFrame;
