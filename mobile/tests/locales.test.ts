const mockLocales = jest.fn(() => [{ languageTag: 'tr-TR' }]);
jest.mock('expo-localization', () => ({ getLocales: () => mockLocales() }));

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { initI18n, LANGUAGES, t, type Key } from '../src/i18n';

const codes = Object.keys(LANGUAGES);
const source = LANGUAGES.tr!();
const keys = Object.keys(source) as Key[];
const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

/** As wide as so many Latin letters. */
const columns = (text: string) =>
  [...text.replace(/\p{M}/gu, '')].reduce((sum, letter) => sum + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uff60]/.test(letter) ? 2 : 1), 0);

test('every language of the desktop is there, and no file is forgotten', () => {
  const desktop = readdirSync(join(__dirname, '../../frontend/src/locales')).map((file) => file.replace('.json', ''));
  expect([...codes].sort()).toEqual(desktop.sort());
  expect(readdirSync(join(__dirname, '../src/locales')).length).toBe(codes.length);
});

test.each(codes)('%s has every text, with the same holes', (code) => {
  const texts = LANGUAGES[code]!();
  expect(Object.keys(texts).sort()).toEqual([...keys].sort());
  for (const key of keys) {
    expect(texts[key].trim()).toBe(texts[key]);
    expect(texts[key]).not.toBe('');
    expect([key, holes(texts[key])]).toEqual([key, holes(source[key])]);
  }
});

/** What stands in one line of a fixed width, in the widest language. */
const TIGHT: Partial<Record<Key, number>> = {
  'tab.pad': 12, 'tab.devret': 12, 'tab.pc': 12,
  'quick.cancel': 14, 'quick.fine': 14, 'quick.normal': 14, 'quick.coarse': 14,
};
/** In a third of the row: two lines, broken between words. */
const THIRDS = keys.filter((key) => /^set\.(strip|three_tap)_/.test(key));

test.each(codes)('%s fits where the place is fixed', (code) => {
  const texts = LANGUAGES[code]!();
  for (const [key, most] of Object.entries(TIGHT)) expect([key, columns(texts[key as Key]) <= most]).toEqual([key, true]);
  for (const key of THIRDS) {
    expect([key, Math.max(...texts[key].split(' ').map(columns)) <= 13]).toEqual([key, true]);
    expect([key, columns(texts[key]) <= 24]).toEqual([key, true]);
  }
});

test("Android's own texts are there in every language too", () => {
  const res = join(__dirname, '../modules/opendex/android/src/main/res');
  const names = (folder: string) =>
    [...readFileSync(join(res, folder, 'strings.xml'), 'utf8').matchAll(/ name="(\w+)"/g)].map(([, name]) => name).sort();
  const folders = readdirSync(res).filter((folder) => folder.startsWith('values-') && folder !== 'values-night');
  expect(folders).toHaveLength(codes.length - 1);          // English is in `values`
  for (const folder of folders) expect([folder, names(folder)]).toEqual([folder, names('values')]);
});

test.each([
  ['tr-TR', 'Vazgeç'], ['pt-PT', 'Cancelar'], ['id-ID', 'Batal'], ['zh-Hans-CN', '取消'], ['ar-EG', 'Cancel'],
])('%s reads "%s"', (tag, text) => {
  mockLocales.mockReturnValue([{ languageTag: tag }]);
  initI18n();
  expect(t('action.cancel')).toBe(text);
});

test('Chinese goes by the script', () => {
  const read = (tag: string) => {
    mockLocales.mockReturnValue([{ languageTag: tag }]);
    initI18n();
    return t('tab.devret');
  };
  expect(['zh-Hant-TW', 'zh-HK', 'zh-Hant'].map(read)).toEqual(['接手', '接手', '接手']);
  expect(['zh-Hans-HK', 'zh-CN', 'zh'].map(read)).toEqual(['接力', '接力', '接力']);
});
