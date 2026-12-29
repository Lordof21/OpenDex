/**
 * The JSON half of docs/PHONE_APP_PROTOCOL.md that the screens see: what the PC may say, checked field by field, and
 * the types of what the screens may answer. Frames, the handshake, `result` and `pong` belong to link/Wire.java and
 * link/LinkCore.java. Everything read here comes from outside, so it enters as `unknown`.
 */

export const REASONS = [
  'bad_frame', 'bad_message',
  'bad_proof', 'unknown_phone', 'proto_app_old', 'proto_pc_old', 'busy', 'pair_closed',
  'permission_off', 'pc_locked', 'admin_window',
  'pc_asleep', 'pc_off', 'other_network', 'no_network', 'no_answer', 'firewall', 'cut', 'updating', 'lost', 'timeout',
  'opendex_off', 'other_phone', 'handoff_failed', 'no_window', 'phone_reconnecting', 'app_locked', 'need_adb',
  'source_gone', 'seek_failed', 'route_failed',
  'window_gone', 'window_minimized', 'view_failed', 'view_replaced', 'no_encoder', 'no_decoder',
  'no_space', 'write_failed', 'too_big', 'hash_mismatch', 'source_lost',
  'gesture_taken',
] as const;

export const KEYS = [
  'enter', 'backspace', 'delete', 'tab', 'escape', 'space', 'up', 'down', 'left', 'right', 'home', 'end',
  'pageup', 'pagedown', 'insert', 'printscreen', 'win', 'media_play',
  'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12',
] as const;

export type Reason = (typeof REASONS)[number];
export type KeyName = (typeof KEYS)[number];

// --- checks: each returns the clean value or throws, and only `parse` catches ---

type Check<T> = (value: unknown) => T;
type Shape = Record<string, Check<unknown>>;
/** A field that may be missing is an optional one. */
type Clean<S extends Shape> =
  & { [K in keyof S as undefined extends ReturnType<S[K]> ? never : K]: ReturnType<S[K]> }
  & { [K in keyof S as undefined extends ReturnType<S[K]> ? K : never]?: ReturnType<S[K]> };

const wrong = (): never => {
  throw new TypeError('bad_message');
};

const flag: Check<boolean> = (value) => (typeof value === 'boolean' ? value : wrong());

const number = (low: number, high: number): Check<number> => (value) =>
  Number.isSafeInteger(value) && (value as number) >= low && (value as number) <= high ? (value as number) : wrong();

/** A name that is too long is cut, by whole characters: it only has to fit on a card. */
const text = (most: number): Check<string> => (value) => {
  if (typeof value !== 'string') return wrong();
  return value.length <= most ? value : [...value].slice(0, most).join('');
};

const id = (pattern: RegExp): Check<string> => (value) =>
  typeof value === 'string' && pattern.test(value) ? value : wrong();

const one = <const T extends string>(...choices: readonly T[]): Check<T> => (value) =>
  choices.includes(value as T) ? (value as T) : wrong();

const orNull = <T>(check: Check<T>): Check<T | null> => (value) => (value === null ? null : check(value));

const maybe = <T>(check: Check<T>): Check<T | undefined> => (value) => (value === undefined ? undefined : check(value));

const list = <T>(check: Check<T>, most: number): Check<T[]> => (value) =>
  Array.isArray(value) && value.length <= most ? value.map(check) : wrong();

const record = <S extends Shape>(shape: S): Check<Clean<S>> => (value) => {
  if (typeof value !== 'object' || value === null) return wrong();
  const clean: Record<string, unknown> = {};
  for (const [name, check] of Object.entries(shape)) {
    const field = check((value as Record<string, unknown>)[name]);
    if (field !== undefined) clean[name] = field;
  }
  return clean as Clean<S>;
};

const COUNT = number(0, 2 ** 31 - 1);
const U32 = number(0, 2 ** 32 - 1);
const MS = number(0, Number.MAX_SAFE_INTEGER);
const HEX16 = id(/^[0-9a-f]{16}$/);
const REASON = one(...REASONS);
const CONTEXT = one('slides', 'browser', 'opendex', 'other');
const INPUT = one('mouse', 'touch');

// --- what the PC says ---

const STATE = {
  lock: one('open', 'locked', 'secure'),
  front: one('normal', 'admin'),
  control: one('on', 'off'),
  opendex: one('running', 'reconnecting', 'off'),
  // From a PC that can say it: what works between OpenDeX and this phone.
  phone: maybe(one('ready', 'weak', 'lost', 'connecting', 'waiting_permission', 'other', 'none')),
  helper: maybe(one('ok', 'repairing', 'down')),
  stuck: maybe(COUNT),
  own_window: flag,
  scroll_natural: flag,
  app: one('ok', 'update', 'app_old', 'pc_old'),
  bundled: COUNT,
  can_sleep: flag,
  wired: flag,
  // From a PC that knows other systems than Windows (lib/pcSystem.ts). Plain texts: a newer PC may have more of them.
  os: maybe(text(16)),
  can: maybe(list(text(16), 16)),
  needs: maybe(list(text(16), 8)),
};

const source = record({
  id: text(300),
  side: one('pc', 'phone'),
  name: text(60),
  browser: maybe(flag),
  level: orNull(number(0, 100)),
  copy: flag,
  /** Of an app of the phone whose sound can be moved. */
  where: maybe(one('pc', 'phone', 'both')),
  playing: flag,
  video: orNull(
    record({
      pos: orNull(MS), len: orNull(MS), at: MS, now: MS, seekable: flag, arrows: flag, live: flag,
      /** There is a track before this one, and one after it. */
      prev: maybe(flag), next: maybe(flag),
    }),
  ),
  order: COUNT,
});

const pcWindow = record({
  id: id(/^(screen|w[0-9a-f]{1,16})$/),
  title: text(120),
  app: text(60),
  min: flag,
  protected: flag,
  resizable: flag,
  context: CONTEXT,
});

const devretItem = record({
  id: text(100),
  package: text(300),
  name: text(60),
  where: one('pc', 'phone'),
  front: flag,
  locked: flag,
  icon: text(64),
});

const SAID = {
  bye: { reason: one('user', 'background', 'sleep', 'shutdown', 'replaced', 'cut') },
  ready: {
    state: record(STATE),
    pc_name: text(60),
    pc_version: text(20),
    endpoint: id(/^([0-9a-f]{64})?$/),
  },
  state: STATE,
  sources: { items: list(source, 24), volume: orNull(text(300)), video: orNull(text(300)) },
  windows: { items: list(pcWindow, 60) },
  devret: { phone: one('this', 'other', 'none'), items: list(devretItem, 30) },
  'view.opened': {
    view: U32, w: COUNT, h: COUNT, context: CONTEXT, input: INPUT, resizable: flag, secure: flag,
  },
  /** Another window lies over it on the PC: the picture stands still until this one is in front again. */
  'view.behind': { view: U32, on: flag },
  'view.closed': { view: U32, code: REASON },
  caret: { editable: flag, password: flag },
  feel: { kind: one('snap', 'drop', 'edge') },
  'file.accept': { file: HEX16, offset: MS },
  'file.state': { file: HEX16, state: one('done', 'failed'), code: maybe(REASON) },
  pick: { pick: HEX16, accept: one('image', 'any'), multiple: flag },
  'power.count': { act: one('lock', 'sleep'), left: number(-1, 2 ** 31 - 1) },
  /** Not from the PC: the native side has stored a picture and names its file. */
  image: { slot: text(64), path: text(1_000) },
  /** Not from the PC either: what this phone shows, to be typed at the PC, while a phone is paired by QR code. */
  digits: { code: id(/^[0-9]{4}$/) },
  /** Nor this: whether the app lies over the phone's lock screen. */
  phone: { locked: flag },
  /** Nor this: a file has come from the PC, and the app may not say so yet. */
  arrived: {},
} as const;

type Said = { [K in keyof typeof SAID]: { t: K } & Clean<(typeof SAID)[K]> };

export type Message = Said[keyof Said];
export type PcState = Clean<typeof STATE>;
export type Source = ReturnType<typeof source>;
export type PcWindow = ReturnType<typeof pcWindow>;
export type DevretItem = ReturnType<typeof devretItem>;

/** The message, or null for an unknown name and for anything that breaks its own rules. Never throws. */
export function parseMessage(json: string): Message | null {
  return parse(json, (value) => {
    const name = value.t;
    if (typeof name !== 'string' || !Object.hasOwn(SAID, name)) return wrong();
    const message = { t: name, ...record(SAID[name as keyof Said])(value) } as Message;
    if (message.t === 'file.state' && message.state === 'failed' && message.code === undefined) return wrong();
    return message;
  });
}

// --- what the native side says about the line ---

const LINK = record({
  link: one('UNPAIRED', 'IDLE', 'CONNECTING', 'CONNECTED', 'GRACE', 'RECONNECTING', 'WAITING'),
  reason: orNull(REASON),
  line: orNull(one('usb', 'wifi')),
  rtt: orNull(COUNT),
  pc: orNull(record({ id: HEX16, name: text(60), version: text(20), endpoint: text(16) })),
  pcs: list(record({ id: HEX16, name: text(60), wired: flag, valid: flag }), 5),
});

export type LinkInfo = ReturnType<typeof LINK>;

export function parseLink(json: string): LinkInfo | null {
  return parse(json, LINK);
}

function parse<T>(json: string, check: (value: Record<string, unknown>) => T): T | null {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null ? check(value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// --- what the screens may answer; gestures and the volume of a moving finger never pass through JavaScript ---

type Media = { src: string };

/** Sent and forgotten. */
export type Outgoing =
  | { t: 'surface'; name: 'pad' | 'pc' | 'devret' | 'view' | 'none' }
  | { t: 'key'; key: KeyName; mods: Modifier[] }
  | { t: 'key'; key: string; mods: [Modifier, ...Modifier[]] }
  | { t: 'win.list'; thumbs: boolean; w: number }
  | { t: 'view.resize'; view: number; w: number; h: number }
  | { t: 'view.set'; view: number; mobile: boolean; input: 'mouse' | 'touch' }
  | { t: 'view.close'; view: number }
  | { t: 'strip'; act: StripAct }
  | { t: 'devret.list' }
  /** `own`: a touchpad is in front, and three fingers on it are no shortcut of the phone. */
  | { t: 'prefs'; feel: boolean; own: boolean };

/** Answered by one `result`; the native side adds `rid`. */
export type Request =
  | ({ t: 'seek'; to: number } & Media)
  | ({ t: 'media'; act: 'toggle' | 'prev' | 'next' } & Media)
  | ({ t: 'media'; act: 'jump'; by: -10_000 | 10_000 } & Media)
  | ({ t: 'media'; act: 'route'; to: 'pc' | 'phone' | 'both' } & Media)
  | ({ t: 'arrows'; n: number } & Media)
  | { t: 'win.close'; id: string }
  | {
      t: 'view.open'; kind: 'window' | 'screen' | 'lens'; id?: string;
      w: number; h: number; density: number; mobile: boolean;
    }
  | { t: 'devret.move'; id: string; to: 'phone' | 'pc' }
  | { t: 'go' }
  | { t: 'power'; act: 'lock' | 'sleep' | 'cancel' }
  | { t: 'opendex.start' }
  | { t: 'opendex.repair' }
  | { t: 'file.show'; file: string }
  | { t: 'update.ask' };

/** Why the native side or the PC said no, from what a promise was rejected with. */
export function reasonOf(error: unknown): Reason {
  const code = (error as { code?: unknown } | null)?.code;
  return REASONS.find((reason) => reason === code) ?? 'timeout';
}

export type Modifier = 'ctrl' | 'alt' | 'shift' | 'win';
export type StripAct =
  | 'next' | 'prev' | 'tab_next' | 'tab_prev' | 'tab_new' | 'tab_close' | 'back' | 'home' | 'recents';
