// "Ekranı kapla" tam ekrandaki PiP'te: Tauri'nin toggleMaximize'ı tam ekrandan çıkarmaz, önce çıkılıp sonra kaplanır.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const os = { fullscreen: false, maximized: false };
const osWindow = {
  isFullscreen: vi.fn(async () => os.fullscreen),
  isMaximized: vi.fn(async () => os.maximized),
  setFullscreen: vi.fn(async (on) => { os.fullscreen = on; }),
  maximize: vi.fn(async () => { os.maximized = true; }),
  unmaximize: vi.fn(async () => { os.maximized = false; }),
  toggleMaximize: vi.fn(async () => { if (!os.fullscreen) os.maximized = !os.maximized; }),
  onResized: vi.fn(async () => () => {}),
  onMoved: vi.fn(async () => () => {}),
  innerPosition: vi.fn(async () => ({ x: 100, y: 100 })),
  innerSize: vi.fn(async () => ({ width: 400, height: 700 })),
  scaleFactor: vi.fn(async () => 1),
};

vi.mock('@tauri-apps/api/webviewWindow', () => ({ getCurrentWebviewWindow: () => osWindow }));
vi.mock('../src/window/pip/pipBridge.js', async (original) => ({ ...(await original()), isTauriHost: () => true }));

import { usePipOsWindow } from '../src/window/pip/usePipOsWindow.js';
import { useOsWindowController } from '../src/window/titlebar/useOsWindowController.js';

const state = (fullscreen, maximized) => Object.assign(os, { fullscreen, maximized });
const settled = (fullscreen, maximized) => waitFor(() => expect(os).toEqual({ fullscreen, maximized }));

const paths = {
  'başlıktaki düğme': () => {
    const { result } = renderHook(() => useOsWindowController({ win: { id: 'w1' }, pipWindow: window, setPipWindow: () => {} }));
    return () => result.current.handleMaximize();
  },
  'başlığa çift tık': () => {
    const { result } = renderHook(() => usePipOsWindow());
    return () => result.current.toggleMaximize();
  },
  'yerleşim menüsü': () => {
    const { result } = renderHook(() => usePipOsWindow());
    return () => result.current.snap('max');
  },
};

beforeEach(() => { vi.clearAllMocks(); state(false, false); });
afterEach(cleanup);

describe.each(Object.keys(paths))('ekranı kapla — %s', (path) => {
  it('tam ekrandan çıkar ve ekranı kaplar', async () => {
    const press = paths[path]();
    state(true, false);
    await act(async () => { press(); });
    await settled(false, true);
  });

  it('tam ekrana kaplıyken girilmişse çıkınca kaplı kalır (geri küçülmez)', async () => {
    const press = paths[path]();
    state(true, true);
    await act(async () => { press(); });
    await settled(false, true);
  });

  it('normal pencereyi kaplar', async () => {
    const press = paths[path]();
    await act(async () => { press(); });
    await settled(false, true);
  });
});

describe('ekranı kapla — tam ekran değilken', () => {
  it.each(['başlıktaki düğme', 'başlığa çift tık'])('%s kaplı pencereyi eski boyutuna döndürür', async (path) => {
    const press = paths[path]();
    state(false, true);
    await act(async () => { press(); });
    await settled(false, false);
  });
});
