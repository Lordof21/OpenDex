// The decision table of "phone notifications in Windows": what is shown, how loudly, with which buttons — and what is not shown.
import { describe, expect, it } from 'vitest';
import { planFor, signatureOf, SOUND_GAP_MS } from '../src/winToasts/toastModel.js';

const message = (over = {}) => ({
  id: 'a1', package: 'com.whatsapp', app_name: 'WhatsApp', category: 'msg', title: 'Ahmet', text: 'Geliyor musun?',
  is_ongoing: false, kind: 'normal', silent: false, dnd: false, alert_once: false, progress: null, otp: null, actions: [], fresh: true,
  ...over,
});
const call = (over = {}) => message({ id: 'c1', package: 'com.google.android.dialer', category: 'call', title: 'Annem', text: 'Gelen arama', kind: 'call', is_ongoing: true, ...over });
const alarm = (over = {}) => message({ id: 'al1', package: 'com.google.android.deskclock', category: 'generic', title: 'Alarm', text: '07:30', kind: 'alarm', is_ongoing: true, ...over });
const download = (value, over = {}) => message({ id: 'd1', package: 'com.android.chrome', category: 'generic', title: 'film.mp4', text: 'İndiriliyor', is_ongoing: true, progress: { value, max: 100, indeterminate: false }, ...over });

const ctx = (over = {}) => ({ appName: 'WhatsApp', hideContent: false, soundEnabled: true, now: 100_000, quietIfFocused: ['main'], ...over });
const up = (item, over = {}) => ({ kind: item.kind, sig: signatureOf(item), soundAt: 0, ...over });
const spec = (item, shown, c) => planFor(item, shown, ctx(c)).spec;

describe('what belongs on Windows', () => {
  it('a new message', () => {
    expect(planFor(message(), undefined, ctx())).toMatchObject({
      op: 'show',
      spec: { id: 'a1', title: 'Ahmet', body: 'Geliyor musun?', kind: 'normal', popup: true, silent: false, dismissible: true },
    });
  });

  it.each([
    ['a music player', { category: 'media' }],
    ['a system notice', { category: 'sys' }],
    ['a running service', { is_ongoing: true }],
  ])('not %s', (_name, over) => {
    expect(planFor(message(over), undefined, ctx())).toBeNull();
  });

  it.each([
    ['turns into a music player', { category: 'media' }],
    ['turns into a running service', { is_ongoing: true }],
  ])('a card whose notification %s is taken down', (_name, over) => {
    expect(planFor(message(over), up(message()), ctx())).toEqual({ op: 'remove' });
  });
});

describe('only what arrives now', () => {
  it.each([
    ['was in the shade when the phone connected', false],
    ['came in an event without the flag (marked as read)', undefined],
  ])('nothing for a notification that %s', (_name, fresh) => {
    expect(planFor(message({ fresh }), undefined, ctx())).toBeNull();
  });

  it('"marked as read" leaves the card as it is', () => {
    expect(planFor(message({ fresh: undefined, read: true }), up(message()), ctx())).toBeNull();
  });

  it('the same words again are the same card', () => {
    expect(planFor(message(), up(message()), ctx())).toBeNull();
  });

  it('a new message in the same chat replaces the card: same id', () => {
    expect(spec(message({ text: 'Neredesin?' }), up(message()))).toMatchObject({ id: 'a1', body: 'Neredesin?', popup: true });
  });
});

describe('as loud as the phone was', () => {
  it.each([
    ['muted on the phone', { silent: true }, {}],
    ['sound switched off in OpenDeX', {}, { soundEnabled: false }],
  ])('%s: a banner without sound', (_name, over, c) => {
    expect(spec(message(over), undefined, c)).toMatchObject({ silent: true, popup: true });
  });

  it('held back by the phone’s Do Not Disturb: no banner, no sound', () => {
    expect(spec(message({ dnd: true }), undefined)).toMatchObject({ silent: true, popup: false });
  });

  it('"alert once": the first one rings', () => {
    expect(spec(message({ alert_once: true }), undefined)).toMatchObject({ silent: false, popup: true });
  });

  it('"alert once": its updates change the card quietly', () => {
    expect(spec(message({ alert_once: true, text: 'düzenlendi' }), up(message()))).toMatchObject({ silent: true, popup: false });
  });

  it('a second message right after one that rang is silent', () => {
    const shown = up(message(), { soundAt: 100_000 - SOUND_GAP_MS + 1 });
    expect(spec(message({ text: '2' }), shown).silent).toBe(true);
  });

  it('…and rings again after the gap', () => {
    const shown = up(message(), { soundAt: 100_000 - SOUND_GAP_MS });
    expect(spec(message({ text: '2' }), shown).silent).toBe(false);
  });

  it('a silent replacement does not restart the gap: a chatty group still rings now and then', () => {
    const shown = up(message(), { soundAt: 99_000 });
    expect(planFor(message({ text: '2' }), shown, ctx()).record.soundAt).toBe(99_000);
  });

  it('a card that rang remembers when', () => {
    expect(planFor(message(), undefined, ctx()).record.soundAt).toBe(100_000);
  });
});

describe('calls', () => {
  it('a ringing call: Answer and Decline, although its notification is ongoing', () => {
    expect(spec(call(), undefined)).toMatchObject({
      kind: 'call', popup: true, silent: false,
      buttons: [{ id: 'answer', label: 'Aç' }, { id: 'decline', label: 'Reddet' }],
    });
  });

  it('removing a call card deletes nothing on the phone', () => {
    expect(spec(call(), undefined).dismissible).toBe(false);
  });

  it('the app’s own buttons are not mixed in', () => {
    expect(spec(call({ actions: [{ action_id: 0, title: 'Mesajla reddet' }] }), undefined).buttons).toHaveLength(2);
  });

  it('answered on the phone: the card goes', () => {
    expect(planFor(call({ kind: 'normal', text: 'Devam eden arama' }), up(call()), ctx())).toEqual({ op: 'remove' });
  });

  it('answered on the phone, same words: the card still goes', () => {
    expect(planFor(call({ kind: 'normal' }), up(call()), ctx())).toEqual({ op: 'remove' });
  });

  it('a call that was already ringing when the phone connected is not announced', () => {
    expect(planFor(call({ fresh: false }), undefined, ctx())).toBeNull();
  });

  it('an update of the same ringing call does not ring again', () => {
    expect(planFor(call(), up(call()), ctx())).toBeNull();
  });

  it('a ringing call is never held back for having rung a moment ago', () => {
    expect(spec(call({ text: 'Annem arıyor' }), up(call(), { soundAt: 99_999 })).silent).toBe(false);
  });
});

describe('alarms', () => {
  it('a ringing alarm carries the clock’s own buttons', () => {
    const actions = [{ action_id: 0, title: 'Ertele' }, { action_id: 1, title: 'Kapat' }];
    expect(spec(alarm({ actions }), undefined)).toMatchObject({
      kind: 'alarm', dismissible: false, buttons: [{ id: 'a-0', label: 'Ertele' }, { id: 'a-1', label: 'Kapat' }],
    });
  });

  it('switched off on the phone but still posted: the card goes', () => {
    expect(planFor(alarm({ kind: 'normal' }), up(alarm()), ctx())).toEqual({ op: 'remove' });
  });
});

describe('downloads', () => {
  it('a download is a card with a bar, without banner or sound', () => {
    expect(spec(download(30), undefined)).toMatchObject({ popup: false, silent: true, dismissible: false, buttons: [], progress: { value: 0.3, indeterminate: false } });
  });

  it('10 → 20 → 30 %: the same id every time', () => {
    const ids = [10, 20, 30].map((v) => spec(download(v), undefined).id);
    expect(new Set(ids)).toEqual(new Set(['d1']));
  });

  it('the same percent again: nothing', () => {
    expect(planFor(download(30), up(download(30)), ctx())).toBeNull();
  });

  it('indeterminate, with no maximum: no division by zero', () => {
    expect(spec(download(0, { progress: { value: 0, max: 0, indeterminate: true } }), undefined).progress).toEqual({ value: 0, indeterminate: true });
  });
});

describe('buttons', () => {
  it('a code comes first, with the code on the button', () => {
    expect(spec(message({ otp: '482913' }), undefined)).toMatchObject({ copy: '482913', buttons: [{ id: 'copy', label: '482913 · Kopyala' }] });
  });

  it('then the app’s buttons, three in all', () => {
    const actions = [0, 1, 2, 3].map((n) => ({ action_id: n, title: `b${n}` }));
    expect(spec(message({ otp: '482913', actions }), undefined).buttons.map((b) => b.id)).toEqual(['copy', 'a-0', 'a-1']);
  });

  it('a button keeps the phone’s number for it', () => {
    const actions = [{ action_id: 2, title: 'Sessize al' }];
    expect(spec(message({ actions }), undefined).buttons).toEqual([{ id: 'a-2', label: 'Sessize al' }]);
  });

  it('no code, no copy', () => {
    expect(spec(message(), undefined).copy).toBeNull();
  });
});

describe('the "..." menu: open the page on this PC', () => {
  const MUTE = { id: 'mute_app', label: 'WhatsApp burada çıkmasın' };
  const page = 'https://www.reddit.com/r/hukuk/comments/1ypd3o1/bunu_kullanmak_legal_mi/';

  it('a notification that stands for a page gets it, naming the site, and keeps its buttons', () => {
    const actions = [{ action_id: 0, title: 'Go to Community' }, { action_id: 1, title: 'Mute Community' }];
    const s = spec(message({ web_url: page, actions }), undefined);
    expect(s.contextActions).toEqual([{ id: 'open_pc', label: "PC'de aç (reddit.com)" }, MUTE]);
    expect(s.buttons.map((b) => b.id)).toEqual(['a-0', 'a-1']);
  });

  it('the site is not named while the content is hidden', () => {
    const s = spec(message({ web_url: page }), undefined, { hideContent: true });
    expect(s.contextActions).toEqual([{ id: 'open_pc', label: "PC'de aç" }, MUTE]);
    expect(JSON.stringify(s)).not.toMatch(/reddit/i);
  });

  it.each([
    ['no page', {}],
    ['an address that is not https', { web_url: 'http://www.reddit.com/a' }],
    ['something that is not an address', { web_url: 'javascript:alert(1)' }],
    ['a running download', { web_url: page, is_ongoing: true, progress: { value: 5, max: 100, indeterminate: false } }],
  ])('only the way to silence the app for %s', (_name, over) => {
    expect(spec(message(over), undefined).contextActions).toEqual([MUTE]);
  });

  it('never on a call or an alarm', () => {
    expect(spec(call({ web_url: page }), undefined).contextActions).toEqual([]);
    expect(spec(alarm({ web_url: page }), undefined).contextActions).toEqual([]);
  });

  it('a page that arrives later changes the card (the menu entry has to appear)', () => {
    expect(signatureOf(message({ web_url: page }))).not.toBe(signatureOf(message()));
  });
});

describe('hide the content', () => {
  const hidden = { hideContent: true };

  it('a message shows the app and nothing of the message', () => {
    const s = spec(message(), undefined, hidden);
    expect([s.title, s.body]).toEqual(['WhatsApp', 'Yeni bildirim']);
    expect(JSON.stringify(s)).not.toMatch(/Ahmet|Geliyor/);
  });

  it('a call shows that somebody calls, not who', () => {
    const s = spec(call(), undefined, { ...hidden, appName: 'Telefon' });
    expect([s.title, s.body]).toEqual(['Telefon', 'Gelen arama']);
    expect(JSON.stringify(s)).not.toContain('Annem');
  });

  it('an alarm', () => {
    expect(spec(alarm(), undefined, hidden).body).toBe('Alarm çalıyor');
  });

  it('a code can still be copied but is not written anywhere visible', () => {
    const s = spec(message({ otp: '482913', text: 'Kodunuz 482913' }), undefined, hidden);
    expect(s.copy).toBe('482913');
    const { copy: _copy, ...visible } = s;
    expect(JSON.stringify(visible)).not.toContain('482913');
    expect(s.buttons[0].label).toBe('Kodu kopyala');
  });
});

it('the windows that already show the app travel with it', () => {
  expect(spec(message(), undefined, { quietIfFocused: ['main', 'os-window-7'] }).quietIfFocused).toEqual(['main', 'os-window-7']);
});
