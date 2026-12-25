import { useLocales } from 'expo-localization';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { setAndroidLanguage, snapshot } from '../bridge';
import { initI18n, LANGUAGES, pickLanguage, shownLanguage } from '../i18n';

/** From this Android on every app has a language of its own in the system, and the notices of ours follow it too. */
const PER_APP = 33;
const KEY = 'language.v1';

/** Chosen in the app, on an Android that cannot remember it for us. Null: the phone's. */
export const useChosen = create<{ language: string | null }>(() => ({ language: null }));

/** Before the first frame. */
export function hydrateLanguage(): void {
  const stored = snapshot().app.sdk < PER_APP ? Storage.getItemSync(KEY) : null;
  const language = stored !== null && stored in LANGUAGES ? stored : null;
  useChosen.setState({ language });
  initI18n(language ?? undefined);
}

/** `null` goes back to the phone's own language. */
export function chooseLanguage(language: string | null): void {
  if (snapshot().app.sdk >= PER_APP) {
    setAndroidLanguage(language);
    return;
  }
  Storage.setItemSync(KEY, language ?? '');
  useChosen.setState({ language });
}

/** The one that is wanted now. Whoever draws with it as a `key` begins anew when the user has changed it, here or in Android. */
export function useLanguage(): string {
  const locales = useLocales();
  const language = useChosen((chosen) => chosen.language) ?? pickLanguage(locales);
  if (language !== shownLanguage()) initI18n(language);
  return language;
}
