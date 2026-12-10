// Pure rules of the panel (tested on their own).
import { t } from '../i18n/index.js';
import { deviceNameAndLink } from '../wireless/connectionStatus.js';

/** The header's two lines and its status dot. */
export function headerLine({ connectionState, device, battery, linkWeak }) {
  if (connectionState === 'disconnected' || connectionState === 'checking') {
    return { title: t('common.cihaz_bagli_degil'), sub: '', dot: 'bg-muted-foreground/45', warning: false };
  }
  const { name, link } = device ? deviceNameAndLink(device) : {};
  const title = name || t('flyout.telefon');
  if (connectionState === 'reconnecting') return { title, sub: t('flyout.yeniden_baglaniyor'), dot: 'bg-warning animate-pulse', warning: true };
  const parts = [link, linkWeak && t('flyout.baglanti_zayif'), battery != null && `%${battery}`];
  return { title, sub: parts.filter(Boolean).join(' · '), dot: linkWeak ? 'bg-warning' : 'bg-success', warning: Boolean(linkWeak) };
}

/** The dot on the Phone tab: low battery, a hot phone or a weak link. */
export function needsAttention({ battery, thermal, linkWeak }) {
  const low = battery?.level != null && battery.level < 15 && !battery.is_charging;
  return Boolean(low || linkWeak || (thermal && thermal !== 'none' && thermal !== 'light'));
}

/** The window the third tab manages: the one that had focus last, else the top-most. */
export function targetWindow(windows, pickedId = null) {
  return (
    windows.find((w) => w.id === pickedId)
    || windows.find((w) => w.focused)
    || windows.reduce((top, w) => (!top || (w.zIndex ?? 0) > (top.zIndex ?? 0) ? w : top), null)
  );
}
