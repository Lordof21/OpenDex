// The backend's list of windows against what the user has just done here, and what a lost link or a refused move leaves behind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { resetLiveSettingsForTests } from '../src/settings/liveSettings.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { saveAppGeometry, useWindowStore } from '../src/window/windowStore.js';

const S = () => useWindowStore.getState();
const win = (id, over = {}) => ({
  id, package: `com.${id}`, title: id, x: 10, y: 10, w: 600, h: 400, zIndex: 1, focused: false, minimized: false, maximized: false,
  deviceW: 600, deviceH: 356, wsUrl: `/ws/video/${id}`, ...over,
});
const task = (id, over = {}) => ({ windowId: id, package: `com.${id}`, title: id, bounds: [0, 0, 800, 600], ...over });
const eco = (tasks, over = {}) => ({ id: 'eco-workspace', isEcoWorkspace: true, tasks, wsUrl: '/ws/video/anchor', zIndex: 1, vdW: 1920, vdH: 1080, ...over });
const listed = (id, over = {}) => ({ window_id: id, package: `com.${id}`, minimized: false, frozen: false, ...over });
const member = (id, over = {}) => listed(id, { workspace_id: 'eco', task_bounds: [0, 0, 800, 600], ...over });

/** GET /api/windows is answered by hand; everything else at once. */
function heldList() {
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  api.get.mockImplementation((path) => (path === '/api/windows' ? held : Promise.resolve({})));
  return (list) => answer(list);
}
const listIs = (list) => api.get.mockImplementation((path) => Promise.resolve(path === '/api/windows' ? list : {}));
const toasts = () => useSystemStore.getState().toasts.map((t) => t.message);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetLiveSettingsForTests();
  api.post.mockResolvedValue({ ok: true });
  listIs([]);
  useSystemStore.setState({ toasts: [] });
  useWindowStore.setState({ windows: [], nextZ: 5, appLockEnabled: {}, handoffMap: {}, appLockMap: {} });
});
afterEach(() => vi.useRealTimers());

describe('a lost link', () => {
  it('the Workspace is no longer frozen once its members run again', async () => {
    useWindowStore.setState({ windows: [win('a'), eco([task('t1')])] });
    S().applyBackendEvent({ type: 'device_lost', payload: {} });
    expect(S().windows.map((w) => w.frozen)).toEqual([true, true]);
    listIs([listed('a'), member('t1')]);
    await S().syncWindowsWithBackend();
    expect(S().windows.map((w) => w.frozen)).toEqual([false, false]);
  });

  it("OpenDeX's own windows neither freeze nor go when the phone's session ends", () => {
    const files = S().openFilesWindow();
    useWindowStore.setState((s) => ({ windows: [...s.windows, win('a', { x: 77 })] }));
    S().applyBackendEvent({ type: 'device_lost', payload: {} });
    expect(S().windows.find((w) => w.id === files).frozen).toBeFalsy();
    S().closeAllWindows();
    expect(S().windows.map((w) => w.id)).toEqual([files]);
    expect(JSON.stringify(localStorage)).toContain('77');                  // where the phone's window stood is remembered
  });
});

describe('what the user has just done stands until the backend has answered', () => {
  it('a list made before the window was minimised does not open it again', async () => {
    useWindowStore.setState({ windows: [win('a')] });
    const answer = heldList();
    const syncing = S().syncWindowsWithBackend();
    await S().minimizeWindow('a');                                         // asked and answered while the list is on its way
    answer([listed('a', { minimized: false })]);
    await syncing;
    expect(S().windows[0].minimized).toBe(true);
    listIs([listed('a', { minimized: false })]);                           // a list asked for later is the truth
    await S().syncWindowsWithBackend();
    expect(S().windows[0].minimized).toBe(false);
  });

  it('an app opened into the Workspace meanwhile stays in it', async () => {
    useWindowStore.setState({ windows: [eco([task('t1')])] });
    const answer = heldList();
    const syncing = S().syncWindowsWithBackend();
    S()._insertWorkspaceTask({ window_id: 't2', ws_url: '/ws/video/anchor' }, 'com.t2', 't2');
    answer([member('t1')]);
    await syncing;
    expect(S().windows[0].tasks.map((t) => t.windowId)).toEqual(['t1', 't2']);
  });

  it('which apps are behind the app lock is kept although no window is new', async () => {
    useWindowStore.setState({ windows: [win('a')] });
    listIs([listed('a', { app_lock_enabled: true })]);
    await S().syncWindowsWithBackend();
    expect(S().appLockEnabled['com.a']).toBe(true);
  });
});

describe('minimising does not move the app', () => {
  it('a window whose app is on the phone still says so when it comes back', async () => {
    useWindowStore.setState({ windows: [win('a', { handoffToPhone: true })] });
    await S().minimizeWindow('a');
    expect(S().windows[0]).toMatchObject({ minimized: true, handoffToPhone: true });
    await S().restoreWindow('a');
    expect(S().windows[0]).toMatchObject({ minimized: false, handoffToPhone: true });
  });
});

describe('the Workspace', () => {
  it('comes to the front with the app that was opened into it', () => {
    useWindowStore.setState({ windows: [eco([task('t1')], { focusedTaskId: 't1', zIndex: 1 }), win('a', { zIndex: 5, focused: true })] });
    S()._insertWorkspaceTask({ window_id: 't2', ws_url: '/ws/video/anchor' }, 'com.t2', 't2');
    expect(S().windows[0]).toMatchObject({ focused: true, focusedTaskId: 't2', zIndex: 6 });
  });

  it('an app that had a window of its own is not shown twice', () => {
    useWindowStore.setState({ windows: [eco([task('t1')]), win('a')] });
    S()._insertWorkspaceTask({ window_id: 'a', ws_url: '/ws/video/anchor' }, 'com.a', 'a');
    expect(S().windows).toHaveLength(1);
    expect(S().windows[0].tasks.map((t) => t.windowId)).toEqual(['t1', 'a']);
  });

  it('a refused move in or out is told, not reported as done', async () => {
    useWindowStore.setState({ windows: [win('a'), eco([task('t1')])] });
    api.post.mockRejectedValue(new Error('meşgul'));
    expect(await S().dockToWorkspace('a')).toBe(false);
    expect(await S().popOutToDesktop('t1')).toBe(false);
    expect(toasts()[0]).toMatch(/aktarma başarısız/);
    expect(toasts()[1]).toMatch(/çıkarılamadı: meşgul/);
  });

  it('a window that comes out of it takes the place and choices the app had', () => {
    saveAppGeometry('com.t1', { x: 40, y: 50, w: 700, h: 500, headerMode: 'hover', resolutionLocked: true });
    useWindowStore.setState({ windows: [eco([task('t1')])] });
    S()._applyPopoutResult('t1', '/ws/video/t1', 700, 456);
    expect(S().windows[0]).toMatchObject({ id: 't1', x: 40, y: 50, w: 700, h: 500, headerMode: 'hover', resolutionLocked: true });
  });

  it('a task that left is not the one in front any more', () => {
    useWindowStore.setState({ windows: [eco([task('t1'), task('t2')], { focusedTaskId: 't2' })] });
    S()._removeWorkspaceTaskLocally('t2');
    expect(S().windows[0].focusedTaskId).toBeNull();
  });
});

describe('two placements within half a second', () => {
  it('the second one is carried out although the first is still settling', () => {
    vi.useFakeTimers();
    useWindowStore.setState({ windows: [win('a')] });
    const box = (x, y, w, h) => ({ x, y, w, h });
    S().setPendingResizeTransition('a', box(10, 10, 600, 400), box(0, 0, 512, 718));
    S().onNewResolutionFrameArrived('a', { width: 512, height: 672 });
    vi.advanceTimersByTime(400);
    S().setPendingResizeTransition('a', box(0, 0, 512, 718), box(512, 0, 512, 359));
    vi.advanceTimersByTime(200);                                           // the first one's clean-up is due now
    S().onNewResolutionFrameArrived('a', { width: 512, height: 312 });
    expect(S().windows[0]).toMatchObject({ x: 512, y: 0, w: 512, h: 359 });
    vi.advanceTimersByTime(600);
    expect(S().windows[0]).toMatchObject({ pendingResizeTransition: null, isSnapSettling: false });
  });
});

describe('sending to the phone', () => {
  it('"take it back" does nothing until the app has arrived there', async () => {
    useWindowStore.setState({ windows: [win('a')] });
    let arrive;
    api.post.mockImplementation((path) => (path === '/api/windows/handoff' ? new Promise((resolve) => { arrive = resolve; }) : Promise.resolve({ ok: true })));
    const sending = S().handoffWindowToPhone('a');
    expect(S().windows[0].movingToPhone).toBe(true);
    await S().reclaimWindow('a');
    expect(api.post.mock.calls.filter(([path]) => path === '/api/windows/reclaim')).toHaveLength(0);
    arrive({ ok: true });
    await sending;
    expect(S().windows[0].movingToPhone).toBe(false);
    await S().reclaimWindow('a');
    expect(api.post.mock.calls.filter(([path]) => path === '/api/windows/reclaim')).toHaveLength(1);
  });
});

describe('Esc', () => {
  const esc = () => ({ key: 'Escape', preventDefault: vi.fn() });
  it('leaves full screen only for the window in front', () => {
    const toggleFullscreen = vi.fn();
    useWindowStore.setState({ toggleFullscreen, windows: [win('a', { fullscreen: true }), win('b', { focused: true })] });
    expect(S().handleWindowManagerShortcut(esc())).toBe(false);
    useWindowStore.setState({ windows: [win('a', { fullscreen: true, focused: true })] });
    expect(S().handleWindowManagerShortcut(esc())).toBe(true);
    expect(toggleFullscreen).toHaveBeenCalledWith('a');
  });
});
