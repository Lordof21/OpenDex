import { afterEach, expect, it } from 'vitest';
import { t } from '../src/i18n/index.js';
import { setPlatformForTest } from '../src/lib/platform.js';
import source from '../src/locales/tr.json';

afterEach(() => setPlatformForTest(null));

it('a text that names Windows has another wording off Windows, any other text has one', () => {
  expect(t('wintoast.title')).toBe(source['wintoast.title']);
  setPlatformForTest({ os: 'linux' });
  expect(t('wintoast.title')).toBe(source['wintoast.title@other']);
  expect(t('common.kapat')).toBe(source['common.kapat']);
});

it('no second wording names Windows', () => {
  expect(Object.entries(source).filter(([key, text]) => key.endsWith('@other') && text.includes('Windows'))).toEqual([]);
});
