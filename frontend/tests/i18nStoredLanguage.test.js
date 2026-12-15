// Dil bir pencerede değişince, ayrı webview'lar (tray paneli/flyout, PiP, uygulama pencereleri) kendilerini yeniden yükler.
import { describe, expect, it, vi } from 'vitest';

import { currentLanguage, languageCodes, onStoredLanguageChanged } from '../src/i18n/index.js';

const KEY = 'opendex.language';
const other = () => languageCodes().find((code) => code !== currentLanguage());

describe('onStoredLanguageChanged', () => {
  it('başka pencerede seçilen yeni dilde yeniden yükler', () => {
    const reload = vi.fn();
    expect(onStoredLanguageChanged({ key: KEY, newValue: other() }, { reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('aynı dil, bilinmeyen dil, silinen değer ve başka anahtar yeniden yüklemez', () => {
    const reload = vi.fn();
    expect(onStoredLanguageChanged({ key: KEY, newValue: currentLanguage() }, { reload })).toBe(false);
    expect(onStoredLanguageChanged({ key: KEY, newValue: 'xx-yok' }, { reload })).toBe(false);
    expect(onStoredLanguageChanged({ key: KEY, newValue: null }, { reload })).toBe(false);
    expect(onStoredLanguageChanged({ key: null, newValue: null }, { reload })).toBe(false);
    expect(onStoredLanguageChanged({ key: 'baska.anahtar', newValue: other() }, { reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
