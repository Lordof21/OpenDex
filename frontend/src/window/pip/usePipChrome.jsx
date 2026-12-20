// The chrome every frameless Tauri PiP wears — the stream PiP (PipApp) and the Workspace PiP (WorkspacePipApp): its header (a row,
// or floating over the picture in full screen / when maximized / in "hover" mode), the Hub, always-on-top, and dragging by the
// header. One implementation: a fix here is a fix in both. Draw the result with <PipFrame {...chrome.frameProps}>.

import React, { useRef, useState } from 'react';
import TitleBar from '../TitleBar.jsx';
import { useWindowHub } from '../titlebar/useWindowHub.js';
import { useWindowStore } from '../windowStore.js';
import { isHeaderHidden } from '../windowModel.js';
import { useFastEdgeReveal } from './useFastEdgeReveal.js';
import { usePipHeaderGrow } from './usePipHeaderGrow.js';

const NO_FRAME = { current: null };
const noop = () => {};

/**
 * @param winId   the window's id in THIS webview's store
 * @param win     that window (null until it is set up)
 * @param os      usePipOsWindow()
 * @param title   (optional) the header's title instead of win.title
 * @param hub     extra useWindowHub options (onPip, onSend, …)
 * @returns { headerOverlay, chromeless, hub, frameProps }  `frameProps` (null until `win` exists) goes to <PipFrame>.
 */
export function usePipChrome({ winId, win, os, effectiveSettings, title, hub: hubOptions = {} }) {
  const [titleHold, setTitleHold] = useState(false);   // the layout menu / audio panel hang below the header: they keep a floating header down
  const hubRef = useRef(null);

  const toggleAlwaysOnTop = () => {
    const next = !win?.pinned;
    useWindowStore.getState().togglePinWindow(winId);
    os.setAlwaysOnTop(next);
  };

  const hub = useWindowHub({
    win: { ...(win || { id: winId }), fullscreen: os.fullscreen },   // full screen is the OS window's state here
    effectiveSettings,
    pipOpen: true,
    // The Hub is anchored to the header: when the window changes to / from full screen it is closed (it would otherwise keep the
    // floating header down for good, over a picture that just changed size).
    onFullscreen: () => {
      os.toggleFullscreen();
      hubRef.current?.setHubOpen(false);
    },
    onAlwaysOnTop: toggleAlwaysOnTop,
    ...hubOptions,
  });
  hubRef.current = hub;

  // Does the header float over the picture? In full screen and when maximized always (like a DeX window); otherwise the window's
  // header mode → the global setting. Maximized comes from the OS window (`os.maximized`): `maximized` in this webview's store is
  // always true. The window grows / shrinks for the header (usePipHeaderGrow) only when the MODE changes.
  const headerHiddenByMode = win && effectiveSettings ? isHeaderHidden({ ...win, maximized: false, fullscreen: false }, effectiveSettings) : null;
  usePipHeaderGrow(os, headerHiddenByMode);
  const chromeless = os.maximized || os.fullscreen;
  const headerOverlay = chromeless || Boolean(headerHiddenByMode);
  const headerRevealed = useFastEdgeReveal({ enabled: headerOverlay, holdOpen: hub.hubOpen || titleHold });

  if (!win) return { headerOverlay, chromeless, hub, frameProps: null };

  // The maximize button's icon follows the OS window's real state.
  const titleWin = { ...win, title: title || win.title, maximized: os.maximized && !os.fullscreen, fullscreen: false };
  // Press on the header: one click drags (Windows edge snapping included), a double click maximizes / restores (also out of full screen).
  const onDragStart = (event) => {
    if (event.button !== 0) return;
    if (event.detail >= 2) os.toggleMaximize();
    else if (!os.fullscreen) os.startDragging();
  };

  const titleBar = (
    <TitleBar
      win={titleWin}
      onDragStart={onDragStart}
      frameRef={NO_FRAME}
      pipWindow={window}
      setPipWindow={noop}
      isPip
      hubOpen={hub.hubOpen}
      onToggleHub={hub.toggleHub}
      hubButtonRef={hub.hubButtonRef}
      onSnap={os.snap}
      onHoldChange={setTitleHold}
    />
  );

  return { headerOverlay, chromeless, hub, frameProps: { os, headerOverlay, headerRevealed, titleBar, hub } };
}
