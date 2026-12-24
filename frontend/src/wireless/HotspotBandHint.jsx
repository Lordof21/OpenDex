// "Your hotspot is on 2.4 GHz": a small card, shown only when the session runs over the phone's own hotspot AND the phone says it
// transmits on 2.4 GHz (GET /api/device/hotspot-link). It never blocks anything. Changing the band restarts the hotspot and so cuts
// this very connection: once the setting is opened the card turns into the three steps and stays up through the drop.
import { useEffect, useRef, useState } from 'react';
import { WifiLow } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { api } from '../lib/api.js';
import { cn } from '../lib/utils.js';
import { Z_INDEX } from '../ui/zIndex.js';
import { useSetupStore } from '../setup/setupModel.js';
import { useSystemStore } from '../state/systemStore.js';
import { isWirelessLink, statusFromDevices } from './connectionStatus.js';
import { t } from '../i18n/index.js';

export const NEVER_KEY = 'opendex.hotspotBandHint.never';

const silencedForGood = () => {
  try { return localStorage.getItem(NEVER_KEY) === '1'; } catch { return false; }
};

/** The serial of the wireless session, or null (USB, nothing connected). */
const wirelessSerial = (s) => (
  s.connectionState === 'connected' && isWirelessLink(s.devices) ? statusFromDevices(s.devices).device?.serial ?? null : null
);

export default function HotspotBandHint() {
  const firstSession = useSetupStore((s) => s.firstSession);
  const serial = useSystemStore(wirelessSerial);
  const [step, setStep] = useState(null);          // null (hidden) | 'ask' | 'steps'
  const [opening, setOpening] = useState(false);
  const later = useRef(new Set());                 // links the user said "later" to, until the app is restarted

  useEffect(() => {
    if (!serial || silencedForGood()) {
      setStep((now) => (now === 'steps' ? now : null));   // the steps outlive the drop they cause
      return undefined;
    }
    let stale = false;
    api.get('/api/device/hotspot-link')
      .then((link) => {
        if (stale) return;
        const slow = Boolean(link?.over_hotspot) && link.band === '2.4';
        if (!slow) setStep(null);                  // back on 5 GHz: nothing left to say
        else if (!later.current.has(serial)) setStep((now) => now ?? 'ask');
      })
      .catch(() => { /* a suggestion: an unreadable phone means no card */ });
    return () => { stale = true; };
  }, [serial]);

  if (!step || firstSession) return null;

  const close = () => {
    if (serial) later.current.add(serial);
    setStep(null);
  };
  const never = () => {
    try { localStorage.setItem(NEVER_KEY, '1'); } catch { /* private mode: it asks again next time */ }
    setStep(null);
  };
  const open = async () => {
    setOpening(true);
    const res = await api.post('/api/device/hotspot-settings').catch(() => null);
    setOpening(false);
    if (!res?.ok) useSystemStore.getState().pushToast(t('wireless.hotspot_band_open_failed'), { tone: 'warning' });
    setStep('steps');                              // also when it did not open: the steps are what the user needs
  };

  return (
    <div
      role="status"
      data-testid="hotspot-band-hint"
      style={{ zIndex: Z_INDEX.toast }}
      className={cn('fixed bottom-[62px] right-3 w-[340px] max-w-[calc(100vw-24px)] rounded-[16px] border border-border/70 bg-popover p-4 text-popover-foreground shadow-lg')}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-muted text-foreground">
          <WifiLow className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-snug">
            {t(step === 'ask' ? 'wireless.hotspot_band_title' : 'wireless.hotspot_band_steps_title')}
          </p>
          {step === 'ask' ? (
            <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{t('wireless.hotspot_band_body')}</p>
          ) : (
            <>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[11.5px] leading-snug text-foreground">
                <li>{t('wireless.hotspot_band_step_band')}</li>
                <li>{t('wireless.hotspot_band_step_restart')}</li>
                <li>{t('wireless.hotspot_band_step_rejoin')}</li>
              </ol>
              <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{t('wireless.hotspot_band_steps_note')}</p>
            </>
          )}
        </div>
      </div>
      {step === 'ask' ? (
        <>
          <div className="mt-3 flex gap-2">
            <Button size="lg" className="flex-1 px-3" loading={opening} onClick={open}>{t('wireless.hotspot_band_open')}</Button>
            <Button size="lg" variant="secondary" className="px-4" onClick={close}>{t('wireless.hotspot_band_later')}</Button>
          </div>
          <Button size="xs" variant="ghost" className="mt-1 w-full text-muted-foreground" onClick={never}>{t('wireless.hotspot_band_never')}</Button>
        </>
      ) : (
        <Button size="lg" variant="secondary" className="mt-3 w-full" onClick={close}>{t('wireless.hotspot_band_done')}</Button>
      )}
    </div>
  );
}
