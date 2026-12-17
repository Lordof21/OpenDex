// An app asked for from Windows search (or a shortcut) has to end up in FRONT. Its window is made seconds after the click — the
// phone's stream comes first — and by then Windows no longer lets it take the foreground by itself: the shell is asked to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/tauriShell.js', () => ({
  isFlyoutWebview: () => false,
  invokeShell: vi.fn().mockResolvedValue(false),
  emitShell: vi.fn().mockResolvedValue(true),
  listenShell: vi.fn(() => () => {}),
}));
const own = { unminimize: vi.fn(), setFocus: vi.fn() };
let existing = null;
vi.mock('@tauri-apps/api/webviewWindow', () => ({ WebviewWindow: { getByLabel: vi.fn(async () => existing) } }));
vi.mock('../src/settings/SettingsPanel.jsx', () => ({ openOpenDexSettings: vi.fn() }));

import { open } from '../src/flyout/desktopHost.js';
import { invokeShell } from '../src/lib/tauriShell.js';
import { useWindowStore } from '../src/window/windowStore.js';

const APP = { package: 'com.google.android.youtube' };
const win = { id: 'w1', package: APP.package, minimized: false };
const fronted = () => invokeShell.mock.calls.filter(([command]) => command === 'bring_to_front').map(([, args]) => args.label);

beforeEach(() => {
  vi.useFakeTimers();
  invokeShell.mockClear();
  existing = null;
  useWindowStore.setState({ windows: [], focusWindow: vi.fn(), openWindow: vi.fn(async () => { useWindowStore.setState({ windows: [{ ...win }] }); }) });
});
afterEach(() => vi.useRealTimers());

describe('an app opened from a shortcut', () => {
  it('is brought to the front once its window exists, however long that takes', async () => {
    await open(APP, 'window');
    expect(useWindowStore.getState().windows[0].popOutRequested).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fronted()).toEqual([]);                 // the stream is still starting: there is nothing to raise yet
    existing = own;
    await vi.advanceTimersByTimeAsync(500);
    expect(fronted()).toEqual(['os-window-w1']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fronted()).toEqual(['os-window-w1']);   // once: later the user's own window order is theirs
  });

  it('that is already open in its own window is brought to the front at once', async () => {
    useWindowStore.setState({ windows: [{ ...win }] });
    existing = own;
    await open(APP, 'window');
    expect(fronted()).toEqual(['os-window-w1']);
  });

  it('whose window never comes stops being waited for', async () => {
    await open(APP, 'window');
    await vi.advanceTimersByTimeAsync(120_000);
    existing = own;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fronted()).toEqual([]);
  });
});
