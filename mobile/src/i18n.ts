import { getLocales, useLocales, type Locale } from 'expo-localization';
import i18next from 'i18next';
import type tr from './locales/tr.json';

/** Turkish is the source: a key exists when it stands there, and every other file has the same ones. */
export type Key = keyof typeof tr;

type Texts = Record<Key, string>;

/** Read only when it is wanted, so that a start costs one language and not twenty. */
export const LANGUAGES: Record<string, () => Texts> = {
  tr: () => require('./locales/tr.json') as Texts,
  en: () => require('./locales/en.json') as Texts,
  de: () => require('./locales/de.json') as Texts,
  es: () => require('./locales/es.json') as Texts,
  fr: () => require('./locales/fr.json') as Texts,
  hi: () => require('./locales/hi.json') as Texts,
  id: () => require('./locales/id.json') as Texts,
  it: () => require('./locales/it.json') as Texts,
  ja: () => require('./locales/ja.json') as Texts,
  ko: () => require('./locales/ko.json') as Texts,
  ku: () => require('./locales/ku.json') as Texts,
  nl: () => require('./locales/nl.json') as Texts,
  pl: () => require('./locales/pl.json') as Texts,
  'pt-BR': () => require('./locales/pt-BR.json') as Texts,
  ru: () => require('./locales/ru.json') as Texts,
  th: () => require('./locales/th.json') as Texts,
  uk: () => require('./locales/uk.json') as Texts,
  vi: () => require('./locales/vi.json') as Texts,
  'zh-CN': () => require('./locales/zh-CN.json') as Texts,
  'zh-TW': () => require('./locales/zh-TW.json') as Texts,
};

/** The desktop's rule: the exact language, then its family, then English. */
function pickLanguage(locales: readonly Locale[]): string {
  const codes = Object.keys(LANGUAGES);
  for (const tag of locales.map((one) => one.languageTag.toLowerCase())) {
    // Chinese goes by its script, which the country does not always tell.
    if (tag.startsWith('zh')) return /hant/.test(tag) || !/hans/.test(tag) && /-(tw|hk|mo)$/.test(tag) ? 'zh-TW' : 'zh-CN';
    const family = tag.split('-')[0];
    const found = codes.find((code) => code.toLowerCase() === tag)
      ?? codes.find((code) => code.toLowerCase() === family)
      ?? codes.find((code) => code.toLowerCase().startsWith(`${family}-`));
    if (found) return found;
  }
  return 'en';
}

/** Before the first frame. The app does not ask for a language: Android has a setting for each app. */
export function initI18n(language = pickLanguage(getLocales())): void {
  void i18next.init({
    lng: language,
    resources: { [language]: { translation: LANGUAGES[language]!() } },
    initImmediate: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
  });
}

/** The one that Android wants now. Whoever draws with it as a `key` begins anew when the user has changed it there. */
export function useLanguage(): string {
  const language = pickLanguage(useLocales());
  if (language !== i18next.language) initI18n(language);
  return language;
}

export function t(key: Key, values?: Record<string, string | number>): string {
  return i18next.t(key, values);
}
