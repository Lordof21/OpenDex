// A capture that the phone refuses says so: "couldn't route the sound" alone left the user of issue #2 without a clue where the sound was.
import { describe, expect, it } from 'vitest';

import { t } from '../src/i18n/index.js';
import { audioErrorText } from '../src/ui/audioRouting.jsx';

describe('audioErrorText', () => {
  it.each(['capture_failed: IllegalStateException: AudioRecord not initialized', 'record_refused: sink, builder'])('%s names the phone', (error) => {
    expect(audioErrorText(error)).not.toBe(t('ui.ses_yonlendirilemedi'));
    expect(audioErrorText(error)).toBe(t('ui.ses_telefonca_reddedildi'));
  });

  it('an unknown error keeps the general sentence, no error says nothing', () => {
    expect(audioErrorText('something_else')).toBe(t('ui.ses_yonlendirilemedi'));
    expect(audioErrorText(null)).toBeNull();
  });
});
