// What one phone notification becomes on Windows: nothing, a notification there, or the removal of the one that is up. Pure
// decisions, no I/O — toastController.js carries them out and src-tauri/src/win_toasts.rs draws them.

import { hostOfUrl } from '../lib/openExternal.js';
import { t } from '../i18n/index.js';

/** A second message this soon after one that rang replaces it without ringing again. */
export const SOUND_GAP_MS = 2500;
/** Buttons under an ordinary notification, the copy button and the one that sends an answer included. */
const MAX_BUTTONS = 3;

export const ringingKind = (item) => (item.kind === 'call' || item.kind === 'alarm' ? item.kind : null);

/** What is visible of the notification: the same signature twice is the same card. */
export const signatureOf = (item) =>
  JSON.stringify([item.title, item.text, item.kind || 'normal', item.progress?.value ?? null, item.progress?.max ?? null, item.web_url || null, Boolean(item.can_reply)]);

/** Is this a notification that belongs on Windows at all (whether or not it is new)? */
export function belongs(item) {
  if (item.category === 'media' || item.category === 'sys') return false;
  if (ringingKind(item)) return true;
  return !item.is_ongoing || Boolean(item.progress); // running services stay out, a download is one card
}

function buttonsFor(item, kind, hide, most) {
  if (kind === 'call') {
    return [
      { id: 'answer', label: t('wintoast.answer') },
      { id: 'decline', label: t('wintoast.decline') },
    ];
  }
  if (item.progress) return [];
  const buttons = [];
  if (item.otp) buttons.push({ id: 'copy', label: hide ? t('wintoast.copy_code') : t('wintoast.copy', { code: item.otp }) });
  for (const action of item.actions || []) {
    if (buttons.length >= most) break;
    buttons.push({ id: `a-${action.action_id}`, label: action.title });
  }
  return buttons;
}

/** The text field of a message, where the phone can send an answer right now. What is hidden cannot be answered: one would not see whom. */
function replyFor(item, kind, ctx) {
  if (kind !== 'normal' || !item.can_reply || !ctx.canReply || ctx.hideContent) return null;
  return { id: 'reply', placeholder: item.reply_hint || t('reply.write'), label: t('reply.send') };
}

/**
 * The notification's own "..." menu (and its right-click menu) on Windows: "open the page on this PC", for a notification that stands
 * for one, and "no more of this app here", where one is annoyed by it. Not a button — the buttons under the text stay the phone's own. The site is named unless the content is hidden.
 */
function menuFor(item, kind, hide, appName) {
  if (kind !== 'normal') return [];
  const mute = { id: 'mute_app', label: t('wintoast.mute_app', { app: appName }) };
  if (item.progress || item.is_ongoing) return [mute];
  if (typeof item.web_url !== 'string' || !/^https:\/\//i.test(item.web_url)) return [mute];
  const host = hostOfUrl(item.web_url);
  return [{ id: 'open_pc', label: hide || !host ? t('links.pc_de_ac') : t('links.pc_de_ac_site', { host }) }, mute];
}

function wordsFor(item, kind, hide, appName) {
  if (!hide) return { title: item.title || appName, body: item.text || '' };
  if (kind === 'call') return { title: appName, body: t('wintoast.incoming_call') };
  if (kind === 'alarm') return { title: appName, body: t('wintoast.alarm') };
  return { title: appName, body: t('wintoast.hidden') };
}

/**
 * `shown`: the record of this notification's Windows card, if one is up ({ kind, sig, soundAt }).
 * `ctx`: { appName, allowed (false: the user does not want this one here, toastRules.js), hideContent, canReply, soundEnabled, now, quietIfFocused, backfill } — backfill: the notification is already on the
 * phone and only joins Windows' notification center (no banner, no sound).
 * Returns null (do nothing), { op: 'remove' } or { op: 'show', spec, record }.
 */
export function planFor(item, shown, ctx) {
  const kind = ringingKind(item) || 'normal';
  if (!belongs(item) || ctx.allowed === false) return shown ? { op: 'remove' } : null;
  // It stopped ringing (answered on the phone): the conversation's own notification is not a card.
  if (shown && shown.kind !== 'normal' && kind === 'normal') return { op: 'remove' };
  if (ctx.backfill) {
    if (shown || kind !== 'normal') return null; // a call that was already ringing is not announced late
  } else if (!item.fresh) {
    return null; // only what arrives now is announced: not the shade as it was at connect, not "marked as read"
  }
  const sig = signatureOf(item);
  if (shown && shown.sig === sig) return null;

  const progress = item.progress || null;
  const again = Boolean(shown && item.alert_once);
  const silent = Boolean(
    ctx.backfill || item.silent || item.dnd || !ctx.soundEnabled || progress || again
    || (kind === 'normal' && shown && ctx.now - (shown.soundAt ?? -Infinity) < SOUND_GAP_MS),
  );
  const popup = !ctx.backfill && !item.dnd && !progress && !again;
  const hide = Boolean(ctx.hideContent);
  const reply = replyFor(item, kind, ctx);
  return {
    op: 'show',
    record: { kind, sig, soundAt: silent || !popup ? shown?.soundAt : ctx.now },
    spec: {
      id: item.id,
      package: item.package,
      appName: ctx.appName,
      ...wordsFor(item, kind, hide, ctx.appName),
      kind,
      silent,
      popup,
      // When it reached the phone: what Windows prints on a card that is put up later.
      displayTimestamp: ctx.backfill && item.timestamp > 0 ? new Date(item.timestamp * 1000).toISOString() : null,
      dismissible: kind === 'normal' && !item.is_ongoing,
      buttons: buttonsFor(item, kind, hide, reply ? MAX_BUTTONS - 1 : MAX_BUTTONS),
      reply,
      contextActions: menuFor(item, kind, hide, ctx.appName),
      copy: kind === 'normal' && item.otp ? item.otp : null,
      progress: progress
        ? { value: progress.max > 0 ? progress.value / progress.max : 0, indeterminate: Boolean(progress.indeterminate) }
        : null,
      quietIfFocused: ctx.quietIfFocused || [],
    },
  };
}
