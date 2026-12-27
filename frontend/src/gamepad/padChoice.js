// The controller's way, as the player chooses it (the window's Hub and the layout editor show the same four).
import { t } from '../i18n/index.js';
import { useKeymapStore } from '../keymapper/keymapStore.js';
import { usePadStore } from './padSource.js';

export const padChoiceOptions = (answer) => [
  { value: 'auto', label: t('pad.otomatik') },
  // An old Android stays one. "Not allowed" can be asked again: another phone may be connected by now.
  { value: 'native', label: t('pad.gercek'), title: answer === 'old_android' ? t('pad.eski_android') : undefined, disabled: answer === 'old_android' },
  { value: 'touch', label: t('pad.dokunus') },
  { value: 'off', label: t('common.kapali_2') },
];

export function choosePad(pkg, choice) {
  if (choice === 'native' && usePadStore.getState().answer === 'denied') usePadStore.setState({ answer: null });
  useKeymapStore.getState().setPadChoice(pkg, choice);
}
