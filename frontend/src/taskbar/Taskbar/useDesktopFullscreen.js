import React, { useState, useEffect, useCallback } from 'react';


import { inTauri } from '../../lib/isTauri.js';

/** Full screen of the whole OpenDeX window (the browser's, or the Tauri window's). */
export function useDesktopFullscreen() {
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );

  useEffect(() => {
    const handleFsChange = () => {
      setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleBrowserFullscreen = useCallback(async () => {
    if (inTauri()) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const cur = getCurrentWindow();
        const isFs = await cur.isFullscreen();
        await cur.setFullscreen(!isFs);
        setIsBrowserFullscreen(!isFs);
      } catch (err) {
        console.warn('[Tauri] toggleFullscreen failed:', err);
      }
      return;
    }

    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.warn('[OpenDeX:Taskbar] Fullscreen API error:', err);
    }
  }, []);

  return { isBrowserFullscreen, toggleBrowserFullscreen };
}
