// The overlays a window had when it was popped out (app lock asked on the phone, the app on the phone, the app closed there).
// A PiP is its own webview with its own store: it hears the backend's events from the moment it exists, but what began BEFORE it
// (the lock prompt already waiting, the window already handed to the phone) is told to nobody and the PiP showed a black picture. The
// desktop writes what it knows here as the PiP opens; the PiP takes it once. localStorage is shared by every webview of the app.
const KEY = (id) => `opendex.pip-overlays.${id}`;

/** What the window's overlays say now, or null when it shows none. */
export function overlayStateOf(win) {
  if (!win) return null;
  const state = {};
  if (win.appLockPending) {
    state.appLock = {
      phase: win.appLockPhase || 'waiting',
      since: win.appLockSince || Date.now(),
      dynamic: Boolean(win.appLockDynamic),
      message: win.appLockMessage || '',
    };
  }
  if (win.handoffToPhone) state.handoff = { message: win.handoffMessage || '' };
  if (win.appClosedOnPhone) state.appClosed = true;
  return Object.keys(state).length ? state : null;
}

/** The desktop, as it opens a PiP for `win`. */
export function stashOverlayState(win) {
  try {
    const state = overlayStateOf(win);
    if (state) localStorage.setItem(KEY(win.id), JSON.stringify(state));
    else localStorage.removeItem(KEY(win.id));
  } catch { /* no storage: the PiP starts without them, as before */ }
}

/** The PiP, once, at the start: the window fields that put those overlays back (and the stash is gone). */
export function takeOverlayState(id) {
  try {
    const raw = localStorage.getItem(KEY(id));
    localStorage.removeItem(KEY(id));
    const state = raw ? JSON.parse(raw) : null;
    if (!state || typeof state !== 'object') return {};
    const patch = {};
    if (state.appLock) {
      patch.appLockPending = true;
      patch.appLockPhase = state.appLock.phase || 'waiting';
      patch.appLockSince = state.appLock.since || Date.now();
      patch.appLockDynamic = Boolean(state.appLock.dynamic);
      patch.appLockMessage = state.appLock.message || '';
    }
    if (state.handoff) {
      patch.handoffToPhone = true;
      patch.handoffMessage = state.handoff.message || '';
    }
    if (state.appClosed) patch.appClosedOnPhone = true;
    return patch;
  } catch {
    return {};
  }
}
