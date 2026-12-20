// Web links between the phone and this computer (backend: windows/page_links.py).
//
//   phone → PC   "PC'de aç": the page an app shows opens in the computer's own browser (a YouTube page at the second it is at).
//                Offered only where the app SAYS what page it shows — asked of the phone when the Hub, a taskbar menu or the Media
//                Center opens, never on a timer; an app that says nothing gets no button.
//   PC → phone   "Telefonda aç": the https link on the computer's clipboard opens in a DeX window of the phone app that handles it.
//
// A page is named by its SOURCE: `{ windowId }` (the Hub, the taskbar: the window's own display) or `{ package }` (the Media Center
// lists apps that play, not windows).
import { useEffect, useState } from 'react';

import { api } from '../lib/api.js';
import { hostOfUrl, openExternal } from '../lib/openExternal.js';
import { invokeShell, isFlyoutWebview } from '../lib/tauriShell.js';
import { useSystemStore } from '../state/systemStore.js';
import { t } from '../i18n/index.js';

const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

// ------------------------------------------------------------------ phone → PC

/** A page changes while the user reads: an answer is kept only briefly (the backend keeps its own for the same few seconds). */
const KEEP_MS = 5000;
const known = new Map();   // source key → { link, at } — explicit answers only; an error is never remembered as "no page"
const asking = new Map();  // source key → the question in flight (the Hub and a menu may ask at the same moment)

const keyOf = (source) => (source.windowId ? `w:${source.windowId}` : `p:${source.package}`);

const pathOf = (source, fresh = false) => {
  const base = source.windowId
    ? `/api/windows/${encodeURIComponent(source.windowId)}/page-link`
    : `/api/links/page?package=${encodeURIComponent(source.package)}`;
  if (!fresh) return base;
  return `${base}${base.includes('?') ? '&' : '?'}fresh=1`;
};

/** Forget what is known about a page (tests, and a window whose app changed). No argument: everything. */
export function forgetPageLink(source) {
  if (source === undefined) {
    known.clear();
    asking.clear();
  } else {
    known.delete(keyOf(source));
    asking.delete(keyOf(source));
  }
}

const recall = (key) => {
  const hit = known.get(key);
  return hit && Date.now() - hit.at < KEEP_MS ? hit : null;
};

const shape = (reply) => (reply?.available === true && typeof reply.url === 'string' && reply.url
  ? { url: reply.url, host: reply.host || '', positionMs: Number.isFinite(reply.position_ms) ? reply.position_ms : null, video: reply.video === true }
  : null);

/** `6:39` / `1:02:03` for a second a player is at. */
export function clockOf(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** What the action says next to its name: the site, and for a player the second it is at ("youtube.com · 6:39"). */
export function describeLink(link) {
  if (!link) return '';
  return link.positionMs ? `${link.host} · ${clockOf(link.positionMs)}` : link.host;
}

/**
 * The page a source shows, or null (no page, an app that does not say, a phone that cannot be asked, an old backend). Asked while
 * `enabled` (the Hub or a menu is open), at most once per few seconds per source; `refreshKey` asks again when it changes (a new track).
 */
function usePage(source, enabled, refreshKey) {
  const key = source ? keyOf(source) : null;
  const [link, setLink] = useState(() => (enabled && key ? recall(key)?.link ?? null : null));
  useEffect(() => {
    if (!enabled || !key) {
      setLink(null);
      return undefined;
    }
    if (refreshKey !== undefined) known.delete(key);
    const remembered = recall(key);
    if (remembered) {
      setLink(remembered.link);
      return undefined;
    }
    let live = true;
    let question = asking.get(key);
    if (!question) {
      question = Promise.resolve(api.get(pathOf(source)))
        .then((reply) => {
          const answer = shape(reply);
          if (reply && typeof reply.available === 'boolean') known.set(key, { link: answer, at: Date.now() });
          return answer;
        })
        .catch(() => null)
        .finally(() => asking.delete(key));
      asking.set(key, question);
    }
    question.then((answer) => live && setLink(answer));
    return () => {
      live = false;
    };
    // `source` is rebuilt every render; its key is what identifies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, refreshKey]);
  return link;
}

/** The page of a window's app (the Hub, the taskbar menu). */
export const usePageLink = (windowId, enabled) => usePage(windowId ? { windowId } : null, enabled);

/** The page of an app wherever it is on the phone (the Media Center); `refreshKey` (the track) asks again when it changes. */
export const usePackagePageLink = (pkg, enabled, refreshKey) => usePage(pkg ? { package: pkg } : null, enabled, refreshKey ?? '');

/**
 * Opens the page in the computer's browser. The phone is asked again at the click (the second a player is at moves while a menu is
 * open); the answer the button was shown with is the fallback. A video that is playing on the phone is paused (two sounds otherwise)
 * and the message says so. Never rejects; false when the browser could not be asked.
 */
export async function openPageOnPc(source, shown) {
  let link = shown;
  try {
    link = shape(await api.get(pathOf(source, true))) ?? shown;
  } catch {
    /* the phone did not answer: the page the user saw is the one to open */
  }
  if (!link?.url || !(await openExternal(link.url))) {
    toast(t('links.pc_de_acilamadi'), 'error');
    return false;
  }
  forgetPageLink(source);
  let paused = false;
  if (link.video) {
    try {
      const reply = await api.post('/api/links/pause-phone', source.windowId ? { window_id: source.windowId } : { package: source.package });
      paused = reply?.paused === true;
    } catch {
      /* the page is open; a player that could not be paused is not worth an error */
    }
  }
  toast(t(paused ? 'links.pc_de_acildi_duraklatildi' : 'links.pc_de_acildi', { host: link.host }), 'success');
  return true;
}

/**
 * Opens an https address in the computer's browser: a notification's page, a link copied on the phone. Says how it went; never
 * rejects; false when no browser could be asked.
 */
export async function openUrlOnPc(url) {
  if (!(await openExternal(url))) {
    toast(t('links.pc_de_acilamadi'), 'error');
    return false;
  }
  toast(t('links.pc_de_acildi', { host: hostOfUrl(url) }), 'success');
  return true;
}

// ------------------------------------------------------------------ PC → phone

/** The phone app's window, without starting the app by itself: the link is the thing that starts it. */
async function openViewerWindow(pkg) {
  const app = { package: pkg };
  const options = { auto_start_app: false };
  if (isFlyoutWebview()) {
    // The panel has no windows of its own: the main window opens it (and the backend waits for the window to exist).
    const { sendCommand } = await import('../flyout/desktopMirror.js');
    await invokeShell('flyout_hide');
    await sendCommand({ type: 'open', app, where: 'pc', options });
    return;
  }
  const { open } = await import('../flyout/desktopHost.js');
  await open(app, 'pc', options);
}

/** Opens an https link in a DeX window of the phone app that handles it. Says how it went; never rejects. */
export async function openLinkOnPhone(url) {
  try {
    const { package: pkg } = await api.post('/api/links/viewer', { url });
    await openViewerWindow(pkg);
    const done = await api.post('/api/links/open-on-phone', { url, target: 'window', package: pkg });
    toast(t('links.telefonda_acildi', { host: done?.host || '' }), 'success');
    return true;
  } catch (err) {
    toast(err?.message || t('links.telefonda_acilamadi'), 'error');
    return false;
  }
}

/** "Telefonda aç" on the clipboard row: the single https link the computer's clipboard holds (read now, because the user asked). */
export async function openClipboardLinkOnPhone() {
  try {
    const { url } = await api.post('/api/clipboard/link');
    return await openLinkOnPhone(url);
  } catch (err) {
    toast(err?.message || t('links.telefonda_acilamadi'), 'error');
    return false;
  }
}

/** "PC'de aç" on the clipboard row: the single https link the PHONE's clipboard holds (read now, because the user asked), opened in this PC's browser. */
export async function openPhoneClipboardLinkOnPc() {
  try {
    const { url } = await api.post('/api/clipboard/phone-link');
    return await openUrlOnPc(url);
  } catch (err) {
    toast(err?.message || t('links.pc_de_acilamadi'), 'error');
    return false;
  }
}
