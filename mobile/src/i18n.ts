import { getLocales } from 'expo-localization';
import i18next from 'i18next';
import en from './locales/en.json';
import tr from './locales/tr.json';

/** Turkish is the source: a key exists when it stands there, and every other file has the same ones. */
export type Key = keyof typeof tr;

const files: Record<string, Record<Key, string>> = { tr, en };

/** The desktop's rule: the exact language, then its family, then English. */
function pickLanguage(tags: readonly string[]): string {
  const codes = Object.keys(files);
  for (const tag of tags.map((one) => one.toLowerCase())) {
    const family = tag.split('-')[0];
    const found = codes.find((code) => code.toLowerCase() === tag)
      ?? codes.find((code) => code.toLowerCase() === family)
      ?? codes.find((code) => code.toLowerCase().startsWith(`${family}-`));
    if (found) return found;
  }
  return 'en';
}

/** Before the first frame. The app does not ask for a language: Android has a setting for each app. */
export function initI18n(): void {
  void i18next.init({
    lng: pickLanguage(getLocales().map((locale) => locale.languageTag)),
    resources: Object.fromEntries(Object.entries(files).map(([code, translation]) => [code, { translation }])),
    initImmediate: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
  });
}

export function t(key: Key, values?: Record<string, string | number>): string {
  return i18next.t(key, values);
}
