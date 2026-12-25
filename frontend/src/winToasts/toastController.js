// Keeps Windows' notifications true to the phone's: backend events in, shell commands out, and what the user does to a Windows
// notification back to the phone. No React and no globals — everything it talks to is handed in (useWindowsToasts.js).
//
// Two ways in. A notification that arrives now is announced (banner, sound). One that is already on the phone — it was there
// when OpenDeX connected, when the switch was turned on, when the PC was unlocked — goes into the notification center quietly,
// so the two lists show the same things.

import { planFor, ringingKind, signatureOf } from './toastModel.js';

/** Messages often come as a burst (a group, or a summary that is replaced by its messages a moment later): wait this long. */
export const SETTLE_MS = 350;
/** A download reports every percent; its card is redrawn at most this often. */
export const PROGRESS_EVERY_MS = 1000;
/** A link that drops and is back within this keeps its notifications (the phone restarts adb on a screen lock). */
export const LOST_GRACE_MS = 10_000;
/** A backend that is gone cannot say the phone is: without it for this long, the cards go (and come back with it). */
export const BACKEND_GRACE_MS = 4000;
/** How many of one app's waiting notifications are put up. Windows keeps 20 per app and drops the oldest by itself; staying
 *  well under that is also what lets a removal be told apart from such a drop (win_toasts.rs, Tracker::judge). */
export const PER_APP = 15;

const SESSION_ENDED = new Set(['user_disconnect', 'switch_failed', 'device_switch']);

/**
 * deps: invoke(command, args) → Promise (rejects on failure), context(item) → the ctx of planFor without `now`,
 *       prepare(package) → Promise (the app's icon file), listNotifications() → Promise<items>,
 *       open(item), openOnPc(item), muteApp(package), dismissOnPhone(id), press(id, actionId), answerCall(id, action) → Promise, callFailed(item),
 *       reply(item, text), isOwnEcho(item) → whether it only shows the user's own answer,
 *       onError(what, err), now() → ms
 */
export function createToastController(deps) {
  const shown = new Map(); // id → { kind, sig, soundAt, at, item, token }
  const waiting = new Map(); // id → { item, timer }
  const handled = new Map(); // id → the signature the user already clicked or removed on Windows
  let lostTimer = null;
  let backendTimer = null;
  let backendDown = false;
  let syncTimer = null;
  let token = 0;
  let round = 0; // a sync that was overtaken by a clear (or by a newer sync) puts nothing up
  let clearedMeanwhile = null; // ids removed while a sync is reading the list
  let away = false;
  let linkDown = false;

  function cancelWaiting(id) {
    const entry = waiting.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    waiting.delete(id);
  }

  function takeDown(id) {
    cancelWaiting(id);
    if (!shown.delete(id)) return;
    deps.invoke('win_toast_remove', { id }).catch((err) => deps.onError('remove', err));
  }

  async function put(item, { backfill = false } = {}) {
    const before = shown.get(item.id);
    const plan = planFor(item, before, { ...deps.context(item), now: deps.now(), backfill });
    if (!plan) return;
    if (plan.op === 'remove') return takeDown(item.id);
    token += 1;
    const record = { ...plan.record, at: deps.now(), item, token };
    shown.set(item.id, record);
    try {
      await deps.prepare(item.package);
      if (shown.get(item.id)?.token !== record.token) return; // cleared or replaced while the icon was made
      const up = await deps.invoke('win_toast_show', { spec: plan.spec });
      if (up === false) {
        if (shown.get(item.id)?.token === record.token) shown.delete(item.id); // locked, or the panic key
      } else if (!shown.has(item.id)) {
        deps.invoke('win_toast_remove', { id: item.id }).catch((err) => deps.onError('remove', err)); // cleared while it was going up
      }
    } catch (err) {
      if (shown.get(item.id)?.token === record.token) shown.delete(item.id);
      deps.onError('show', err);
    }
  }

  function delayFor(item) {
    if (ringingKind(item)) return 0;
    const record = shown.get(item.id);
    if (item.progress && record) return Math.max(0, record.at + PROGRESS_EVERY_MS - deps.now());
    return SETTLE_MS;
  }

  function arrived(item) {
    if (!item?.id || deps.isOwnEcho(item)) return;
    if (item.fresh === false) return syncSoon(); // the phone's list as it was at connect
    const queued = waiting.get(item.id);
    if (queued) {
      // Newest content, same timer: a chat that never stops talking still gets its card after SETTLE_MS.
      queued.item = { ...item, fresh: item.fresh || queued.item.fresh };
      if (ringingKind(item)) {
        cancelWaiting(item.id);
        put(queued.item);
      }
      return;
    }
    const delay = delayFor(item);
    if (delay === 0) {
      put(item);
      return;
    }
    const entry = { item, timer: null };
    entry.timer = setTimeout(() => {
      waiting.delete(item.id);
      put(entry.item);
    }, delay);
    waiting.set(item.id, entry);
  }

  function stopSyncing() {
    round += 1;
    clearTimeout(syncTimer);
    syncTimer = null;
  }

  function clearAll() {
    stopSyncing();
    for (const id of [...waiting.keys()]) cancelWaiting(id);
    shown.clear();
    deps.invoke('win_toast_clear').catch((err) => deps.onError('clear', err));
  }

  function keepLink() {
    clearTimeout(lostTimer);
    lostTimer = null;
    linkDown = false;
  }

  /** Makes Windows list what the phone lists: cards of notifications that are gone go, missing ones are put up quietly. */
  async function sync() {
    stopSyncing();
    if (away || linkDown || backendDown) return;
    const mine = round;
    const known = [...shown.entries()].map(([id, record]) => [id, record.token]);
    const cleared = new Set();
    clearedMeanwhile = cleared;
    let items;
    try {
      items = await deps.listNotifications();
    } catch {
      return; // no answer is not "they are all gone"
    }
    if (mine !== round || !Array.isArray(items)) return;
    const there = new Set(items.map((n) => n.id));
    for (const [id, was] of known) if (!there.has(id) && shown.get(id)?.token === was) takeDown(id);
    for (const id of [...handled.keys()]) if (!there.has(id)) handled.delete(id);

    const perApp = new Map();
    const newestFirst = [...items].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const wanted = newestFirst.filter((n) => {
      const count = perApp.get(n.package) || 0;
      if (count >= PER_APP || !planFor(n, undefined, { ...deps.context(n), now: 0, backfill: true })) return false;
      perApp.set(n.package, count + 1);
      return true;
    });
    // Oldest first, one after the other: Windows lists the last one shown on top.
    for (const item of wanted.reverse()) {
      if (mine !== round) return;
      if (cleared.has(item.id) || shown.has(item.id) || waiting.has(item.id)) continue;
      if (handled.get(item.id) === signatureOf(item)) continue;
      await put(item, { backfill: true });
    }
  }

  function backendBack() {
    clearTimeout(backendTimer);
    backendTimer = null;
    backendDown = false;
  }

  function syncSoon() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sync, SETTLE_MS);
  }

  return {
    onBackendEvent(event) {
      const payload = event.payload || {};
      switch (event.type) {
        case 'notification_received':
        case 'notification_updated':
          return arrived(payload);
        case 'notification_cleared':
          clearedMeanwhile?.add(payload.id);
          handled.delete(payload.id);
          return takeDown(payload.id);
        case 'device_lost':
          if (SESSION_ENDED.has(payload.reason)) {
            keepLink();
            return clearAll();
          }
          lostTimer ??= setTimeout(() => {
            lostTimer = null;
            linkDown = true;
            clearAll();
          }, LOST_GRACE_MS);
          return undefined;
        case 'device_reconnected':
        case 'device_connected':
          keepLink();
          return syncSoon();
        case '__stream_closed':
          // Said again by every failed reconnect: the deadline is the first one's.
          if (!backendDown) {
            backendTimer ??= setTimeout(() => {
              backendTimer = null;
              backendDown = true;
              clearAll();
            }, BACKEND_GRACE_MS);
          }
          return undefined;
        case '__stream_open':
          backendBack();
          return sync();
        default:
          return undefined;
      }
    },

    /** Locked or the panic key: the shell has already taken the cards down. Back again: they return, quietly. */
    onPresence({ away: locked, panic } = {}) {
      const was = away;
      away = Boolean(locked || panic);
      if (away) {
        stopSyncing();
        for (const id of [...waiting.keys()]) cancelWaiting(id);
        shown.clear();
      } else if (was) {
        syncSoon();
      }
    },

    /** `{ id, action, text }` from the shell: a click, a button, or the user removed the card. `text` counts with its own button only. */
    async onShellEvent({ id, action, text } = {}) {
      const record = shown.get(id);
      if (!record) return;
      shown.delete(id);
      handled.set(id, record.sig);
      const { item } = record;
      if (action === 'dismissed') {
        if (record.kind === 'normal' && !item.is_ongoing) deps.dismissOnPhone(id);
      } else if (action === 'open') {
        deps.open(item);
      } else if (action === 'open_pc') {
        deps.openOnPc(item); // the page, in this computer's browser: no DeX window
      } else if (action === 'mute_app') {
        deps.muteApp(item.package); // the notification itself stays on the phone and in OpenDeX
      } else if (action === 'reply') {
        if (text?.trim()) deps.reply(item, text);
      } else if (action === 'answer' || action === 'decline') {
        if (record.kind !== 'call') return;
        try {
          await deps.answerCall(id, action);
        } catch (err) {
          deps.onError(action, err);
          deps.callFailed(item);
        }
      } else if (/^a-\d+$/.test(action || '')) {
        deps.press(id, Number(action.slice(2)));
      }
    },

    /** The user has changed which apps may show something here: what may not goes, what may joins the list quietly. */
    retune() {
      for (const [id, { item }] of [...shown]) if (deps.context(item).allowed === false) takeDown(id);
      return sync();
    },

    sync,
    clearAll,
    dispose() {
      keepLink();
      backendBack();
      stopSyncing();
      for (const id of [...waiting.keys()]) cancelWaiting(id);
    },
  };
}
