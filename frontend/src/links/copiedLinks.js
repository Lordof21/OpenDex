// A link just copied on the phone, offered as "PC'de aç" where the user is looking (backend: clipboard/sync.py, modes "links" and
// "auto" — it says WHICH window's app the link was copied in, from the app that was in front on the phone at that moment).
//
//   * with a window: the offer lives on THAT window — a pill in its header and the first tile of its Hub — until it is used, replaced
//     by a newer copy there, or COPIED_LINK_TTL_MS has passed; closing the window drops it;
//   * without one (copied on the phone's own screen, or its app has no window): a short message the user can tap, for the same time.
// An app that SAYS what page it shows (YouTube, a browser) keeps its permanent "PC'de aç" in the Hub (pageLinks.js); an offer here
// comes first while it lasts and, once gone, leaves that one as it was.
import { create } from 'zustand';

import { hostOfUrl } from '../lib/openExternal.js';
import { useSystemStore } from '../state/systemStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { t } from '../i18n/index.js';
import { openUrlOnPc } from './pageLinks.js';

export const COPIED_LINK_TTL_MS = 30_000;

const timers = new Map();   // window id → the timer that takes its offer away
let counter = 0;
let watching = false;

function forget(windowId) {
  clearTimeout(timers.get(windowId));
  timers.delete(windowId);
}

/** An offer goes with its window. Started with the first offer, so a store nobody uses costs nothing. */
function watchWindows() {
  if (watching) return;
  watching = true;
  useWindowStore.subscribe((state) => {
    const { byWindow, drop } = useCopiedLinkStore.getState();
    for (const id of Object.keys(byWindow)) if (!state.windows.some((w) => w.id === id)) drop(id);
  });
}

export const useCopiedLinkStore = create((set, get) => ({
  /** window id → { url, host, seq, at } */
  byWindow: {},

  /**
   * An offer from the backend (`clipboard_link_copied`). Returns where it went: 'window', 'message', or null (not an https address).
   * The address is only ever kept in memory here.
   */
  offer(payload = {}) {
    const url = typeof payload.web_url === 'string' ? payload.web_url : '';
    if (!/^https:\/\//i.test(url)) return null;
    const host = (typeof payload.host === 'string' && payload.host) || hostOfUrl(url);
    const windowId = typeof payload.window_id === 'string' ? payload.window_id : null;
    if (windowId && useWindowStore.getState().windows.some((w) => w.id === windowId)) {
      watchWindows();
      forget(windowId);
      counter += 1;
      set((s) => ({ byWindow: { ...s.byWindow, [windowId]: { url, host, seq: counter, at: Date.now() } } }));
      timers.set(windowId, setTimeout(() => get().drop(windowId), COPIED_LINK_TTL_MS));
      return 'window';
    }
    useSystemStore.getState().pushToast?.(t('links.kopyalandi_pc_de_ac', { host }), {
      tone: 'info',
      durationMs: COPIED_LINK_TTL_MS,
      onClick: () => openUrlOnPc(url),
    });
    return 'message';
  },

  /** The offer on this window is over (used, expired, or the window is gone). */
  drop(windowId) {
    forget(windowId);
    if (!(windowId in get().byWindow)) return;
    set((s) => {
      const { [windowId]: _gone, ...rest } = s.byWindow;
      return { byWindow: rest };
    });
  },

  /** Everything (tests, a new session). */
  reset() {
    for (const id of [...timers.keys()]) forget(id);
    set({ byWindow: {} });
  },
}));

/** The offer on a window, or null. `windowId` null: none asked (a window that cannot have one). */
export const useCopiedLink = (windowId) => useCopiedLinkStore((s) => (windowId ? s.byWindow[windowId] ?? null : null));

/** Opens the offer on a window in the computer's browser; it is over once it opened. False when there was none or no browser. */
export async function openCopiedLink(windowId) {
  const link = useCopiedLinkStore.getState().byWindow[windowId];
  if (!link) return false;
  const opened = await openUrlOnPc(link.url);
  if (opened) useCopiedLinkStore.getState().drop(windowId);
  return opened;
}
