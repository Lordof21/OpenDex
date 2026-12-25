// OpenDeX's own phone app: what is shown in which state, when the panel has to wait, and what each step says.
import { describe, expect, it } from 'vitest';
import { closeMeans, mustWait, replyGate, stepView, surfaceFor, why } from '../src/devices/companionModel.js';

const NOW = 1_000_000;
const status = (state, more = {}) => ({
  supported: true, state, action: null, obstacle: null, job: null, brand: 'Google', phones: [],
  installed: { version_code: 19, version_name: '0.9.6', protocol: 5 },
  bundled: { version_code: 20, version_name: '0.9.7', protocol: 5 },
  answers: { card_no: false, later_version: null, later_until: null, never: false },
  ...more,
});
const answered = (state, answers) => status(state, { answers: { ...status(state).answers, ...answers } });
const working = (step, job = {}, more = {}) =>
  status('old_ok', { job: { id: 'j', action: 'update', step, waiting: false, percent: null, code: null, ...job }, ...more });
const labels = (view) => view.buttons.map((button) => button.label);

describe('what is shown by itself', () => {
  it.each([
    ['not_installed', 'card'], ['old_ok', 'row'], ['foreign', 'row'], ['old_broken', 'panel'], ['pc_old', 'panel'],
    ['same', 'none'], ['newer_ok', 'none'], ['removed', 'none'], ['interrupted', 'none'], [null, 'none'],
  ])('%s: %s', (state, surface) => {
    expect(surfaceFor(status(state), { now: NOW })).toBe(surface);
  });

  it('nothing where there is no remote control, before the first answer, and on a phone that must not be asked about', () => {
    expect(surfaceFor(null, { now: NOW })).toBe('none');
    expect(surfaceFor({ ...status('not_installed'), supported: false }, { now: NOW })).toBe('none');
    expect(surfaceFor(answered('old_broken', { never: true }), { now: NOW })).toBe('none');
  });

  it('nothing the user could not do anyway', () => {
    expect(surfaceFor(status('not_installed', { obstacle: 'unsupported' }), { now: NOW })).toBe('none');
    expect(surfaceFor(status('not_installed', { obstacle: 'no_space' }), { now: NOW })).toBe('card');
  });

  it('a "not now" holds: the card for good, the row for this version, the panel for a day', () => {
    expect(surfaceFor(answered('not_installed', { card_no: true }), { now: NOW })).toBe('none');
    expect(surfaceFor(answered('old_ok', { later_version: 20 }), { now: NOW })).toBe('none');
    expect(surfaceFor(answered('old_ok', { later_version: 19 }), { now: NOW })).toBe('row');
    expect(surfaceFor(answered('old_broken', { later_until: NOW + 1 }), { now: NOW })).toBe('none');
    expect(surfaceFor(answered('old_broken', { later_until: NOW - 1 }), { now: NOW })).toBe('panel');
  });

  it('a newer OpenDeX is asked about first, and the first evening is for the phone', () => {
    for (const state of ['not_installed', 'old_ok', 'old_broken']) {
      expect(surfaceFor(status(state), { now: NOW, updateFirst: true })).toBe('none');
    }
    expect(surfaceFor(status('not_installed'), { now: NOW, firstSession: true })).toBe('none');
  });
});

it('the panel waits for a full screen, a file on its way, a call and another question', () => {
  expect(mustWait({})).toBeNull();
  for (const reason of ['screen', 'window', 'files', 'call', 'question']) expect(mustWait({ [reason]: true })).toBe(reason);
});

describe('the steps', () => {
  it('opens with both versions, or without them when the phone is not on adb', () => {
    expect(stepView(status('old_ok')).body).toBe('0.9.6 → 0.9.7. Eşleşmen ve ayarların kalır.');
    expect(stepView(status('old_broken', { installed: null })).body).toBe('Eşleşmen ve ayarların kalır.');
    expect(labels(stepView(status('foreign')))).toEqual(['Sil ve kur', 'Vazgeç']);
    expect(stepView(status('pc_old')).buttons[0].act).toBe('opendex');
  });

  it('only copying has a percentage and a way back', () => {
    expect(stepView(working('copying', { percent: 40 }))).toMatchObject({ percent: 40, buttons: [{ act: 'close', label: 'İptal' }] });
    expect(stepView(working('installing'))).toMatchObject({ buttons: [] });
    expect(stepView(working('installing')).percent).toBeUndefined();
  });

  it('says where to look on phones that ask on their own screen', () => {
    expect(stepView(working('installing', {}, { brand: 'POCO' }))).toMatchObject({ body: "Telefonda Yükle'ye dokun.", sketch: 'button' });
    expect(stepView(working('installing')).sketch).toBeNull();
    expect(stepView(working('blocked', { code: 'user_restricted' }, { action: 'update' }))).toMatchObject({ sketch: 'switch' });
  });

  it.each([
    ['unsupported', 'desteklenmiyor', []], ['package_missing', 'eksik', ["OpenDeX'i yeniden kur"]], ['need_adb', 'USB', ['Yeniden dene']],
    ['no_space', 'yer yok', ['Yeniden dene']], ['user_restricted', 'USB ile yükle', ['Yeniden dene']],
    ['confirm_closed', 'soru kapandı', ['Yeniden dene']], ['verification', 'güvenlik taraması', ['Yeniden dene']],
  ])('stopped by %s', (code, words, buttons) => {
    const view = stepView(working('blocked', { code }, { action: 'update' }));
    expect(view.body).toContain(words);
    expect(labels(view)).toEqual(buttons);
    expect(view.detail).toBeNull();
  });

  it.each(['busy', 'locked'])('%s goes on by itself, so there is nothing to press', (code) => {
    expect(labels(stepView(working('blocked', { code, waiting: true }, { action: 'update' })))).toEqual([]);
    expect(labels(stepView(working('blocked', { code }, { action: 'update' })))).toEqual(['Yeniden dene']);   // ten minutes later
  });

  it('names the sizes when space is short', () => {
    expect(why('no_space', { need_bytes: 262_144_000, free_bytes: 52_428_800 })).toMatch(/250.*50/);
  });

  it("shows Android's own name for a refusal it has no words for, with the way to the log", () => {
    const view = stepView(working('failed', { code: 'INSTALL_FAILED_OLDER_SDK' }, { action: 'update' }));
    expect(view.detail).toBe('INSTALL_FAILED_OLDER_SDK');
    expect(labels(view)).toEqual(['Yeniden dene', 'Günlüğü aç']);
  });

  it('installed but not connected: what is left is to open it', () => {
    expect(labels(stepView(working('failed', { code: 'no_greeting' }, { action: 'open' })))).toEqual(['Uygulamayı aç']);
  });

  it('ends with the first move after a first installation only', () => {
    expect(stepView(working('done', { action: 'install' })).body).toContain('parmağını kaydır');
    expect(stepView(working('done')).title).toBe('Güncellendi');
  });

  it('closing means later, stop, or go on without me', () => {
    expect(closeMeans(status('old_ok'))).toBe('later');
    for (const step of ['checking', 'blocked', 'copying', 'done', 'failed']) expect(closeMeans(working(step))).toBe('cancel');
    for (const step of ['installing', 'verifying', 'pairing']) expect(closeMeans(working(step))).toBe('minimise');
  });
});

describe('answering a notification', () => {
  const gate = (state, more) => replyGate(status(state, { reply_access: true, ...more }));

  it.each([
    ['same', {}, 'ok'], ['newer_ok', {}, 'ok'], ['old_ok', {}, 'ok'], ['same', { reply_access: false }, 'need_access'],
    ['old_broken', {}, 'need_update'], ['not_installed', { installed: null }, 'need_app'], ['removed', { installed: null }, 'need_app'],
    ['foreign', {}, 'need_app'], ['not_installed', { installed: null, obstacle: 'unsupported' }, 'none'], [null, { installed: null }, 'none'],
  ])('%s %o: %s', (state, more, expected) => {
    expect(gate(state, more)).toBe(expected);
  });

  it('is not offered before the first answer and where there is no phone app', () => {
    expect(replyGate(null)).toBe('none');
    expect(gate('same', { supported: false })).toBe('none');
  });
});
