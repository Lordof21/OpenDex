import Phone from 'lucide-react-native/icons/smartphone';
import { shownLanguage, LANGUAGES, t } from '../i18n';
import { chooseLanguage } from '../state/language';
import { Group, Row } from '../ui/parts';
import { Sheet } from '../ui/Sheet';

/** Each in its own words: whoever cannot read the screen finds theirs. */
export const NAMES: Readonly<Record<string, string>> = {
  tr: 'Türkçe', en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', hi: 'हिन्दी', id: 'Bahasa Indonesia',
  it: 'Italiano', ja: '日本語', ko: '한국어', ku: 'Kurdî', nl: 'Nederlands', pl: 'Polski', 'pt-BR': 'Português (Brasil)',
  ru: 'Русский', th: 'ไทย', uk: 'Українська', vi: 'Tiếng Việt', 'zh-CN': '简体中文', 'zh-TW': '繁體中文',
};

export function LanguageSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const choose = (language: string | null) => {
    onClose();
    chooseLanguage(language);
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('language.title')}>
      <Group>
      <Row icon={Phone} title={t('language.phone')} onPress={() => choose(null)} />
      {Object.keys(LANGUAGES).map((code) => (
        <Row key={code} title={NAMES[code] ?? code} isChosen={code === shownLanguage()} onPress={() => choose(code)} />
      ))}
      </Group>
    </Sheet>
  );
}
