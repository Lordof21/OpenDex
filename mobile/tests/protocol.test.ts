import examples from '../../docs/phone_app_vectors.json';
import { KEYS, REASONS, parseLink, parseMessage } from '../src/protocol';

type Example = {
  name: string; dir: 'up' | 'down'; json?: Record<string, unknown>; expect?: Record<string, unknown>; error?: string;
};

const shared = examples as unknown as { codes: string[]; keys: string[]; vectors: Example[] };
const said = shared.vectors.filter((example) => example.dir === 'down' && example.json);

/** Answered inside the native side: the screens never see them. */
const NATIVE = ['challenge', 'refused', 'result', 'pong'];
const read = (message: unknown) => parseMessage(JSON.stringify(message));

/** `ready` carries more than the screens need; everything else comes through whole. */
const visible = ({ limits, wol, addrs, ...rest }: Record<string, unknown>) => rest;

test.each(said)('$name', ({ json, expect: clean, error }) => {
  const unseen = error !== undefined || NATIVE.includes(json!.t as string);
  expect(read(json)).toEqual(unseen ? null : visible(clean ?? json!));
});

const good = said.filter((example) => !example.error && !NATIVE.includes(example.json!.t as string));

test.each(good)('$name: no field may be missing or of another type', ({ json }) => {
  const optional = (path: string) => path === 'file.state.code' || /\.(browser|prev|next|phone|helper|stuck)$/.test(path);
  const spoil = (value: Record<string, unknown>, path: string, whole: () => unknown) => {
    for (const [name, field] of Object.entries(value)) {
      if (name === 't' || ['limits', 'wol', 'addrs'].includes(name)) continue;
      const here = `${path}.${name}`;
      for (const other of [undefined, 0.5, [[]]]) {
        value[name] = other;
        if (!(other === undefined && optional(here))) expect([here, whole()]).toEqual([here, null]);
      }
      value[name] = field;
      const parts = Array.isArray(field) ? field : [field];
      for (const part of parts) {
        if (typeof part === 'object' && part !== null) spoil(part as Record<string, unknown>, here, whole);
      }
    }
  };
  const copy = structuredClone(json!);
  if (copy.t === 'file.state' && copy.state === 'failed') return; // here the code is required, an example of its own
  spoil(copy, copy.t as string, () => read(copy));
  expect(read(copy)).not.toBeNull();
});

test('text that is not a message is null and never an exception', () => {
  for (const json of ['', 'null', '[]', '1', '"t"', '{', '{"t":5}', '{"t":"toString"}', '{"t":"__proto__"}']) {
    expect(parseMessage(json)).toBeNull();
  }
});

test('a long name is cut between characters, not inside one', () => {
  const app = 'a'.repeat(59) + '👍👍';
  const items = [{ id: 'w1', title: '', app, min: false, protected: false, resizable: true, context: 'other' }];
  expect(read({ t: 'windows', items })).toMatchObject({ items: [{ app: 'a'.repeat(59) + '👍' }] });
});

test('error and key names are the shared ones', () => {
  expect([...REASONS].sort()).toEqual([...shared.codes].sort());
  expect([...KEYS].sort()).toEqual([...shared.keys].sort());
});

test('what the native side says about the line', () => {
  const pc = { id: 'fedcba9876543210', name: 'Example PC', version: '0.9.5', endpoint: '22222222' };
  const pcs = [{ id: pc.id, name: pc.name, wired: true, valid: true }];
  const link = { link: 'WAITING', reason: 'pc_asleep', line: null, rtt: null, pc, pcs };
  expect(parseLink(JSON.stringify(link))).toEqual(link);
  expect(parseLink(JSON.stringify({ ...link, reason: 'tired' }))).toBeNull();
  expect(parseLink(JSON.stringify({ ...link, link: 'SLEEPING' }))).toBeNull();
  expect(parseLink('nonsense')).toBeNull();
});

test('a state may say which system the PC has, and more than this app knows', () => {
  const state = {
    lock: 'open', front: 'normal', control: 'on', opendex: 'off', own_window: false, scroll_natural: true, app: 'ok', bundled: 1,
    can_sleep: true, wired: false,
  };
  const more = { os: 'macos', can: ['windows', 'something_new'], needs: ['input'] };
  expect(parseMessage(JSON.stringify({ t: 'state', ...state, ...more }))).toEqual({ t: 'state', ...state, ...more });
  expect(parseMessage(JSON.stringify({ t: 'state', ...state }))).toEqual({ t: 'state', ...state });
});
