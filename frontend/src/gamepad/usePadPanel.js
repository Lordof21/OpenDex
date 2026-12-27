// The controller's line in a window's Hub: whose it is, which way it goes, and the drawn one's switch.
import { t } from '../i18n/index.js';
import { layoutKey, useKeymapStore } from '../keymapper/keymapStore.js';
import { choosePad, padChoiceOptions } from './padChoice.js';
import { setVirtual, usePadStore } from './padSource.js';
import { usePadRoute } from './usePad.js';

const ROUTE = { native: 'pad.gercek', touch: 'pad.dokunus', off: 'common.kapali_2' };

export function usePadPanel(windowId, pkg) {
  const choice = useKeymapStore((s) => s.padChoice[pkg] || 'auto');
  const nodes = useKeymapStore((s) => s.getActiveKeymap(layoutKey(s, windowId, pkg)));
  const { connected, virtual, answer } = usePadStore();
  const route = usePadRoute(pkg, nodes);
  return {
    choice,
    options: padChoiceOptions(answer),
    now: t(ROUTE[route]),
    hint: connected?.name || (virtual ? t('pad.sanal_kol') : t('pad.takili_degil')),
    virtual,
    onChoice: (next) => choosePad(pkg, next),
    onVirtual: () => setVirtual(!virtual),
  };
}
