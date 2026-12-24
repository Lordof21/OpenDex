// "Interface size": the page zoom of the DeX desktop, for a small or a distant screen. It is the webview's own zoom (not CSS), so
// pointer positions, sizes and devicePixelRatio stay in step, as they do when Windows scales the screen. The tray panel has a
// fixed size and an app's own window is all picture: neither is zoomed.
import { useEffect } from 'react';
import { create } from 'zustand';
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';

const KEY = 'opendex-interface-size';
export const INTERFACE_SIZES = [100, 115, 130];

const read = () => {
  try {
    const saved = Number(window.localStorage.getItem(KEY));
    return INTERFACE_SIZES.includes(saved) ? saved : 100;
  } catch {
    return 100;
  }
};

export const useInterfaceSizeStore = create((set) => ({
  size: read(),
  choose(size) {
    try { window.localStorage.setItem(KEY, String(size)); } catch { /* no storage: for this session only */ }
    set({ size });
  },
}));

export const zoomFactor = () => (inTauri() ? useInterfaceSizeStore.getState().size / 100 : 1);

export function useInterfaceSize(enabled) {
  const size = useInterfaceSizeStore((s) => s.size);
  useEffect(() => {
    if (!enabled || !inTauri()) return;
    import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().setZoom(size / 100))
      .catch((err) => logger.warn('shell', 'arayüz boyutu uygulanamadı', err));
  }, [enabled, size]);
}
