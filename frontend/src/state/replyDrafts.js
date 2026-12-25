// The answers that the user writes into message notifications: a slice of the notification store. In memory only. A draft belongs
// to one chat and not to a card, so it outlives the card: it waits for the chat's next notification, and it is never sent into
// another chat. What the phone did not confirm is never shown as sent, and never sent again by itself.
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';

export const LONGEST_REPLY = 4000;
const ANSWER_MS = 15_000;        // the phone and the messaging app take up to twelve seconds
const SENT_MS = 10_000;          // how long "sent" stays on the card
const KEEP_MS = 10 * 60_000;     // an unfinished answer whose notification is gone

const UNFINISHED = new Set(['EDITING', 'SENDING', 'FAILED']);

/** Something would be lost, or slip away under the typing hand, if this draft's card moved or closed now. */
export const isWriting = (draft) => Boolean(draft?.open && draft.text && UNFINISHED.has(draft.state));

/** The messaging app shows the user's own answer in the notification: that is no new message. */
export const isOwnEcho = (draft, item) =>
  Boolean(draft?.text) && ['SENDING', 'SENT', 'HANDED'].includes(draft.state) && Boolean(item.text?.includes(draft.text));

const ends = new Map();          // id → the timer that drops the draft

function endIn(id, ms, drop) {
  clearTimeout(ends.get(id));
  ends.set(id, setTimeout(() => drop(id), ms));
}

function stay(id) {
  clearTimeout(ends.get(id));
  ends.delete(id);
}

export const replyDrafts = (set, get) => {
  const change = (id, news) => set(({ drafts }) => ({ drafts: { ...drafts, [id]: { ...drafts[id], ...news } } }));

  return {
    // id → { pkg, conversation, text, open, state, code, problem }. state: 'EDITING' → 'SENDING' → 'SENT' | 'HANDED' | 'UNKNOWN' |
    // 'FAILED' (with its code, and problem in the user's words). Only from FAILED it can be sent again.
    drafts: {},

    /** Opens the field on a card, for the chat that the card shows now. */
    openReply(item) {
      const draft = get().drafts[item.id];
      stay(item.id);
      change(item.id, {
        ...(UNFINISHED.has(draft?.state) ? null : { text: '', state: 'EDITING', code: null, problem: null }),
        ...(draft?.state === 'SENDING' ? null : { pkg: item.package, conversation: item.conversation ?? '' }),
        open: true,
      });
    },

    writeReply: (id, text) => change(id, { text, state: 'EDITING', code: null, problem: null }),

    /** Puts the field away. What was written stays for the next time; what is over goes. */
    closeReply(id) {
      const draft = get().drafts[id];
      if (draft?.text && UNFINISHED.has(draft.state)) change(id, { open: false });
      else get().dropDraft(id);
    },

    dropDraft(id) {
      stay(id);
      set(({ drafts: { [id]: _gone, ...drafts } }) => ({ drafts }));
    },

    /**
     * Sends `message`, or what is written on the card. `seen`: the notification as it was when the user wrote, when that was
     * elsewhere (a Windows notification). Resolves to the state it ended in; null when there was nothing to send.
     */
    async sendReply(id, message = get().drafts[id]?.text, seen = null) {
      const text = (message ?? '').trim();
      const before = get().drafts[id];
      if (!text || before?.state === 'SENDING') return null;
      const pkg = seen?.package ?? before?.pkg;
      const conversation = seen?.conversation ?? before?.conversation ?? '';
      stay(id);
      change(id, { pkg, conversation, text, state: 'SENDING', code: null, problem: null });
      let news;
      try {
        // The number belongs to this one attempt. The same request sent twice by the network layer is one message on the phone.
        const { result } = await api.post(
          '/api/notifications/reply',
          { id, message: text, conversation, reply_id: crypto.randomUUID().replaceAll('-', '') },
          { timeoutMs: ANSWER_MS },
        );
        news = { state: result.toUpperCase() };
      } catch (err) {
        const refused = err.status >= 400 && err.status < 500 && err.status !== 408;
        news = refused ? { state: 'FAILED', code: err.code, problem: err.message } : { state: 'UNKNOWN' };
        logger.warn('notifications', 'bildirime yanıt gitmedi ya da sonucu bilinmiyor', { status: err.status, code: err.code });
      }
      change(id, news);
      if (news.state === 'SENT') endIn(id, SENT_MS, get().dropDraft);
      if (news.state !== 'FAILED') {
        set((state) => ({ notifications: state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) }));
      }
      return news.state;
    },
  };
};

/** Keeps the drafts true to the list: without a card an unfinished one waits for its chat to come back, a finished one goes. */
export function followNotifications(store) {
  return store.subscribe((state, before) => {
    if (state.notifications === before.notifications) return;
    const there = new Set(state.notifications.map((n) => n.id));
    for (const [id, draft] of Object.entries(state.drafts)) {
      if (there.has(id)) {
        if (draft.state !== 'SENT') stay(id);
        continue;
      }
      const heir = draft.conversation && draft.state !== 'SENDING' && state.notifications.find((n) => (
        n.can_reply && n.package === draft.pkg && n.conversation === draft.conversation && !state.drafts[n.id]
      ));
      if (!UNFINISHED.has(draft.state)) {
        state.dropDraft(id);
      } else if (heir) {
        state.dropDraft(id);
        store.setState(({ drafts }) => ({ drafts: { ...drafts, [heir.id]: draft } }));
      } else if (!ends.has(id)) {
        endIn(id, KEEP_MS, state.dropDraft);
      }
    }
  });
}
