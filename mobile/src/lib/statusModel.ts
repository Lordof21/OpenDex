import { t, type Key } from '../i18n';
import type { LinkInfo, PcState, Reason } from '../protocol';
import { misses, systemOf, type PcSystem } from './pcSystem';

export type ActionName = 'retry' | 'wake' | 'network' | 'explain' | 'update' | 'phone_settings' | 'pair';
type Action = { name: ActionName; label: Key };

export type Status = {
  text: string;
  /** What to do, in a sentence; only the sheet has room for it. */
  detail: string | null;
  tone: 'ok' | 'busy' | 'warn' | 'error' | 'off';
  action: { name: ActionName; label: string } | null;
  /** A new version waits; it is not urgent, so it is only a dot. */
  hasUpdate: boolean;
};

type Words = { text: Key; detail?: Key; tone?: Status['tone']; action?: Action };

const RETRY: Action = { name: 'retry', label: 'action.retry' };
const NETWORK: Action = { name: 'network', label: 'action.network' };
const PAIR: Action = { name: 'pair', label: 'action.pair' };

/** One line for every name in docs/PHONE_APP_PROTOCOL.md; null for what the user is never told. */
const WORDS: Record<Reason, Words | null> = {
  bad_frame: null,
  bad_message: null,
  bad_proof: null,
  lost: null,
  view_replaced: null,
  unknown_phone: { text: 'reason.unknown_phone', detail: 'reason.unknown_phone_detail', tone: 'error', action: PAIR },
  proto_app_old: {
    text: 'reason.proto_app_old', detail: 'reason.proto_app_old_detail', action: { name: 'update', label: 'action.update' },
  },
  proto_pc_old: { text: 'reason.proto_pc_old', detail: 'reason.proto_pc_old_detail' },
  busy: { text: 'reason.busy', action: RETRY },
  permission_off: { text: 'reason.permission_off', detail: 'reason.permission_off_detail' },
  pc_locked: { text: 'reason.pc_locked', detail: 'reason.pc_locked_detail' },
  admin_window: { text: 'reason.admin_window', detail: 'reason.admin_window_detail' },
  pc_asleep: { text: 'reason.pc_asleep', detail: 'reason.pc_asleep_detail', tone: 'off' },
  pc_off: { text: 'reason.pc_off', tone: 'off' },
  other_network: { text: 'reason.other_network', detail: 'reason.other_network_detail', action: NETWORK },
  no_network: { text: 'reason.no_network', detail: 'reason.no_network_detail', action: NETWORK },
  no_answer: { text: 'reason.no_answer', detail: 'reason.no_answer_detail', action: RETRY },
  firewall: {
    text: 'reason.firewall', detail: 'reason.firewall_detail', action: { name: 'explain', label: 'action.explain' },
  },
  cut: { text: 'reason.cut', tone: 'off', action: { name: 'retry', label: 'action.connect' } },
  updating: { text: 'reason.updating', tone: 'busy' },
  gesture_taken: {
    text: 'reason.gesture_taken', detail: 'reason.gesture_taken_detail',
    action: { name: 'phone_settings', label: 'action.phone_settings' },
  },
  pair_closed: { text: 'reason.pair_closed', detail: 'reason.pair_closed_detail' },
  timeout: { text: 'reason.timeout' },
  need_adb: { text: 'reason.need_adb' },
  opendex_off: { text: 'reason.opendex_off' },
  other_phone: { text: 'reason.other_phone' },
  phone_reconnecting: { text: 'reason.phone_reconnecting' },
  handoff_failed: { text: 'reason.handoff_failed' },
  no_window: { text: 'reason.no_window' },
  app_locked: { text: 'reason.app_locked' },
  source_gone: { text: 'reason.source_gone' },
  seek_failed: { text: 'reason.seek_failed' },
  route_failed: { text: 'reason.route_failed' },
  window_gone: { text: 'reason.window_gone' },
  window_minimized: { text: 'reason.window_minimized' },
  view_failed: { text: 'reason.view_failed' },
  no_encoder: { text: 'reason.view_failed' },
  no_decoder: { text: 'reason.no_decoder' },
  no_space: { text: 'reason.no_space' },
  write_failed: { text: 'reason.write_failed' },
  too_big: { text: 'reason.too_big' },
  hash_mismatch: { text: 'reason.hash_mismatch' },
  source_lost: { text: 'reason.source_lost' },
};

/** Where a sentence names something of Windows, the other systems have one of their own. */
const ELSEWHERE: Partial<Record<Key, Key>> = {
  'reason.pc_locked_detail': 'reason.pc_locked_detail_other',
  'reason.firewall_detail': 'reason.firewall_detail_other',
};
const ALLOW: Record<PcSystem, Key> = {
  windows: 'reason.needs_input', macos: 'reason.needs_input_mac', linux: 'reason.needs_input_linux',
};

const wordingFor = (state: PcState | null, key: Key): Key =>
  (systemOf(state) === 'windows' ? key : ELSEWHERE[key] ?? key);

/** What the user is told, in one sentence. A name that is only for us becomes the general one. */
export const reasonText = (reason: Reason): string => t((WORDS[reason] ?? WORDS.no_answer)!.text);

export const reasonDetail = (reason: Reason): string | null => {
  const detail = WORDS[reason]?.detail;
  return detail ? t(detail) : null;
};

type Situation = Pick<LinkInfo, 'link' | 'reason' | 'pc' | 'pcs'> & {
  state: PcState | null;
  /** The phone's own shortcut took a gesture away, and the user has not been told yet. */
  gestureTaken?: boolean;
};

/** The one thing worth saying now: the first that fits, from the most to the least in the way. */
export function statusOf(now: Situation): Status {
  const words = wordsOf(now);
  return {
    text: 'name' in words ? words.name : t(words.text),
    detail: 'detail' in words && words.detail ? t(wordingFor(now.state, words.detail)) : null,
    tone: words.tone ?? 'warn',
    action: 'action' in words && words.action ? { ...words.action, label: t(words.action.label) } : null,
    hasUpdate: now.link === 'CONNECTED' && now.state?.app === 'update',
  };
}

type Named = { name: string; tone: Status['tone'] };

function wordsOf({ link, reason, pc, pcs, state, gestureTaken }: Situation): Words | Named {
  switch (link) {
    case 'UNPAIRED':
      return { text: 'status.no_pc', tone: 'off', action: PAIR };
    case 'IDLE':
      return { text: 'status.not_connected', tone: 'off', action: { name: 'retry', label: 'action.connect' } };
    case 'WAITING': {
      const words = (reason && WORDS[reason]) ?? WORDS.no_answer!;
      // Only a network card on a cable hears a wake-up packet.
      const canWake = reason === 'pc_asleep' && pcs.some((one) => one.id === pc?.id && one.wired);
      return canWake ? { text: words.text, tone: 'off', action: { name: 'wake', label: 'action.wake' } } : words;
    }
    case 'CONNECTING':
      return { text: 'status.connecting', tone: 'busy' };
    case 'RECONNECTING':
      return { text: 'status.reconnecting', tone: 'busy' };
  }
  const words = state && inTheWay(state, gestureTaken ?? false);
  if (words) return words;
  // While the line is being repaired only the dot goes out: most of the time it is back before anybody reads.
  return { name: pc?.name ?? 'OpenDeX', tone: link === 'GRACE' ? 'busy' : 'ok' };
}

function inTheWay(state: PcState, gestureTaken: boolean): Words | null {
  if (state.control === 'off') return WORDS.permission_off;
  if (state.app === 'app_old') return WORDS.proto_app_old;
  if (state.app === 'pc_old') return WORDS.proto_pc_old;
  if (state.lock === 'secure') return { text: 'reason.pc_secure', detail: 'reason.pc_secure_detail' };
  if (state.lock === 'locked') return WORDS.pc_locked;
  if (misses(state, 'input')) return { text: 'reason.needs_input', detail: ALLOW[systemOf(state)] };
  if (state.front === 'admin') return WORDS.admin_window;
  if (gestureTaken) return WORDS.gesture_taken;
  return null;
}
