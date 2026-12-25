// OpenDeX's own phone app, as the interface sees it (GET /companion): what may be shown now, and the words of every step.
// Pure: requests, clocks and what the user is busy with come from companionStore.js.
import { formatSize } from '../files/formatters.js';
import { t } from '../i18n/index.js';

/** Phones that ask on their own screen before they take an app from a PC, and only with a switch turned on for it. */
const ASKS_ON_ITS_SCREEN = new Set(['xiaomi', 'redmi', 'poco']);
/** Nothing the user could do about it here, so nothing is offered. */
const HOPELESS = new Set(['unsupported', 'package_missing']);

/**
 * What OpenDeX shows about the app by itself: 'none' | 'card' (an offer) | 'row' (one line) | 'panel' (the two cannot work
 * together as they are). `now` in seconds; `updateFirst`: a newer OpenDeX is being announced, one question at a time.
 */
export function surfaceFor(status, { now, updateFirst = false, firstSession = false }) {
  if (!status?.supported || status.answers.never || updateFirst || HOPELESS.has(status.obstacle)) return 'none';
  const { state, answers, bundled } = status;
  if (state === 'not_installed') return answers.card_no || firstSession ? 'none' : 'card';
  if (state === 'old_ok' || state === 'foreign') return answers.later_version >= bundled?.version_code ? 'none' : 'row';
  if (state === 'old_broken' || state === 'pc_old') return answers.later_until > now ? 'none' : 'panel';
  return 'none';
}

/** "Later" as the backend stores it: for this version of the app, or, when the two cannot work together, for a day. */
export const LATER = { old_ok: 'later', foreign: 'later', old_broken: 'later_broken', pc_old: 'later_broken' };

/** Why the panel does not open by itself right now, or null. */
export const mustWait = (busy) => ['screen', 'window', 'files', 'call', 'question'].find((reason) => busy[reason]) ?? null;

/**
 * Whether a notification can be answered here: 'ok', what is missing before it can ('need_update' |
 * 'need_access'), or 'none': without OpenDeX's app on the phone there is no "Reply" at all, and nothing advertises it.
 */
export function replyGate(status) {
  if (!status?.supported || !status.state || HOPELESS.has(status.obstacle)) return 'none';
  if (status.state === 'old_broken') return 'need_update';
  if (!status.installed || status.state === 'foreign') return 'none';
  return status.reply_access ? 'ok' : 'need_access';
}

/** What closing the panel means: an installation goes on without it, everything before and after it is put away. */
export function closeMeans({ job }) {
  if (!job) return 'later';
  return ['installing', 'verifying', 'pairing'].includes(job.step) ? 'minimise' : 'cancel';
}

const WHY = {
  unsupported: () => t('companion.why_unsupported'),
  package_missing: () => t('companion.why_package_missing'),
  need_adb: () => t('companion.why_need_adb'),
  busy: () => t('companion.why_busy'),
  no_space: ({ need_bytes: need, free_bytes: free }) =>
    (need ? t('companion.why_no_space', { need: formatSize(need), free: formatSize(free) }) : t('companion.why_no_space_unknown')),
  locked: () => t('companion.why_locked'),
  user_restricted: () => t('companion.why_user_restricted'),
  confirm_closed: () => t('companion.why_confirm_closed'),
  verification: () => t('companion.why_verification'),
  no_greeting: () => t('companion.why_no_greeting'),
  pair_failed: () => t('companion.why_no_greeting'),
  interrupted: () => t('companion.why_interrupted'),
  device_offline: () => t('companion.why_interrupted'),
  no_device: () => t('companion.why_no_device'),
  not_installed: () => t('companion.removed'),
  not_allowed: () => t('companion.why_not_allowed'),
  remote_off: () => t('companion.why_remote_off'),
  no_network: () => t('companion.why_no_network'),
  pair_closed: () => t('companion.qr_over'),
};

/** A code of the backend in words; a name that OpenDeX does not know (Android's own) gets the general sentence. */
export const why = (code, job = {}) => (WHY[code] ?? (() => t('companion.why_other')))(job);

const START = { act: 'start', main: true };
const later = () => ({ act: 'close', label: t('companion.later') });

function opening({ state, installed, bundled }) {
  const versions = [installed && bundled && `${installed.version_name} → ${bundled.version_name}.`, t('companion.keeps')].filter(Boolean).join(' ');
  switch (state) {
    case 'old_ok':
      return { title: t('companion.new_ready'), body: versions, buttons: [{ ...START, label: t('companion.update') }, later()] };
    case 'old_broken':
      return { title: t('companion.app_old'), body: versions, buttons: [{ ...START, label: t('companion.update') }, later()] };
    case 'pc_old':
      return {
        title: t('companion.pc_old'),
        body: t('companion.pc_old_body'),
        buttons: [{ act: 'opendex', main: true, label: t('companion.update_opendex') }, later()],
      };
    case 'foreign':
      return {
        title: t('companion.foreign'),
        body: t('companion.foreign_body'),
        buttons: [{ ...START, label: t('companion.replace') }, { act: 'close', label: t('common.vazgec') }],
      };
    default:
      return { title: t('companion.name'), body: t('companion.card_facts'), buttons: [{ ...START, label: t('companion.install') }] };
  }
}

function stopped({ job, action }) {
  const known = job.code in WHY;
  const buttons = [];
  if (job.code === 'package_missing') buttons.push({ act: 'opendex', main: true, label: t('companion.reinstall_opendex') });
  else if (action && !job.waiting && job.code !== 'unsupported') {
    buttons.push({ ...START, label: action === 'open' ? t('companion.open_app') : t('companion.again') });
  }
  if (!known) buttons.push({ act: 'log', label: t('companion.open_log') });
  return {
    title: job.step === 'blocked' ? t('companion.blocked') : t('companion.failed'),
    body: why(job.code, job),
    detail: known ? null : job.code,
    sketch: job.code === 'user_restricted' ? 'switch' : null,
    buttons,
  };
}

/**
 * The panel's present step: { title, body?, detail?, percent?, sketch?, buttons }. `sketch`: which part of the phone's screen to
 * draw ('switch' | 'button'). A button's `act` is an action of the store.
 */
export function stepView(status) {
  const { job, brand } = status;
  if (!job) return opening(status);
  const asks = ASKS_ON_ITS_SCREEN.has(brand?.toLowerCase());
  switch (job.step) {
    case 'copying':
      return { title: t('companion.copying'), percent: job.percent ?? 0, buttons: [{ act: 'close', label: t('common.iptal') }] };
    case 'installing':
      return { title: t('companion.installing'), body: asks ? t('companion.press_install') : null, sketch: asks ? 'button' : null, buttons: [] };
    case 'verifying':
    case 'pairing':
      return { title: t('companion.connecting'), buttons: [] };
    case 'done':
      return job.action === 'update'
        ? { title: t('companion.updated'), buttons: [] }
        : { title: t('companion.ready'), body: job.action === 'open' ? null : t('companion.first_move'), buttons: [] };
    case 'blocked':
    case 'failed':
      return stopped(status);
    default:
      return { title: t('companion.checking'), buttons: [] };
  }
}

/** The app's one line in Settings: { words, press?, label? }; `press` is an action of the store. */
export function stateLine({ state, action, obstacle }) {
  if (obstacle === 'unsupported' || obstacle === 'package_missing') return { words: why(obstacle) };
  const act = (words, label, press = 'start') => ({ words, label, press });
  switch (state) {
    case 'not_installed': return act(t('companion.card_facts'), t('companion.install'));
    case 'removed': return act(t('companion.removed'), t('companion.install_again'));
    case 'old_ok': return act(t('companion.new_ready'), t('companion.update'));
    case 'old_broken': return act(t('companion.app_old'), t('companion.update'));
    case 'pc_old': return act(t('companion.pc_old'), t('companion.look'), 'show');
    case 'foreign': return act(t('companion.foreign'), t('companion.look'), 'show');
    case 'same':
    case 'newer_ok':
      if (action === 'install') return act(t('companion.unpaired'), t('companion.pair'));
      return { words: state === 'same' ? t('companion.up_to_date') : t('companion.newer') };
    default: return { words: why('no_device') };
  }
}
