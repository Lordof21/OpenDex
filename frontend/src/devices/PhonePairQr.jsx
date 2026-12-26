// The phone app is paired without a cable: the phone reads a QR code from this screen, the phone then shows four digits, and the user types
// them here: nobody can agree without having looked at their own phone. Not the QR code of the connect dialog, which is for adb; the text says so and leads there.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../lib/api.js';
import { invokeShell } from '../lib/tauriShell.js';
import Button from '../ui/Button.jsx';
import { t } from '../i18n/index.js';
import { cn } from '../lib/utils.js';
import { why } from './companionModel.js';
import { useCompanionStore } from './companionStore.js';
import { useDeviceHubStore } from './deviceHubStore.js';

const RENEW_BEFORE_S = 10;
const ASK_MS = 2_000;                // the news that a phone has read it can be missed, and then nobody could type the number
const PATIENCE_MS = 5 * 60_000;     // nobody has read it for this long: nobody is there

const answer = (accept, number) => api.post('/api/companion/qr/answer', accept ? { accept, number } : { accept });

/** The number on the phone. `onAccept` gets it once all four are there. */
function NumberForm({ pairing, busy, tries, onAccept, onRefuse }) {
  const [number, setNumber] = useState('');
  useEffect(() => { if (tries !== null) setNumber(''); }, [tries]);
  const submit = (event) => {
    event.preventDefault();
    if (number.length === 4 && !busy) onAccept(number);
  };
  return (
    <form onSubmit={submit} className="flex flex-col items-start gap-2">
      <p className="text-[12.5px] font-semibold leading-[18px] text-foreground">{pairing.model}</p>
      {pairing.known && <p>{t('companion.qr_known')}</p>}
      <p>{t('companion.qr_type')}</p>
      <input value={number} onChange={(event) => setNumber(event.target.value.replace(/\D/g, '').slice(0, 4))}
        aria-label={t('companion.qr_number')} aria-invalid={tries !== null} inputMode="numeric" autoComplete="off" autoFocus placeholder="••••"
        className={cn('h-12 w-36 rounded-2xl bg-muted text-center font-mono text-[24px] font-semibold tracking-[0.2em] text-foreground outline-none placeholder:text-muted-foreground/50 focus:ring-2 focus:ring-ring', tries !== null && 'ring-1 ring-destructive')} />
      {tries !== null && <p role="alert" className="text-[11.5px] leading-[16px] text-destructive">{t('companion.qr_wrong', { tries })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={number.length < 4}>{t('companion.qr_accept')}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onRefuse}>{t('companion.qr_refuse')}</Button>
      </div>
    </form>
  );
}

/** `inline`: a part of the connect window, beside its own words: the picture on the left, no title and nothing to close. That window goes on
 * with the phone (`onAdded`). */
export default function PhonePairQr({ onClose, onAdded, inline = false }) {
  const pairing = useCompanionStore((s) => s.status?.pairing ?? null);
  const [code, setCode] = useState(null);           // { picture, seconds }
  const [over, setOver] = useState(null);           // why there is no code any more
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(null);         // how many are left after a wrong number
  const started = useRef(0);
  const read = useRef(false);                       // a phone has used the present code up

  const renew = useCallback(async () => {
    try {
      await invokeShell('ensure_remote');
      const { url, seconds } = await api.post('/api/companion/qr');
      const picture = await QRCode.toDataURL(url, { width: 220, margin: 1 });
      read.current = false;
      setOver(null);
      setCode({ picture, seconds });
    } catch (err) {
      setCode(null);
      setOver(err.code ?? 'remote_off');
    }
  }, []);

  const begin = useCallback(() => {
    started.current = Date.now();
    renew();
  }, [renew]);

  useEffect(() => {
    begin();
    return () => { answer(false).catch(() => {}); };   // the code dies with its picture; without an answer in two minutes
  }, [begin]);

  useEffect(() => {
    if (!code || pairing) return undefined;
    if (read.current) {                             // it left, or was answered: a code works once
      setCode(null);
      setOver('pair_closed');
      return undefined;
    }
    const timer = setTimeout(() => {
      if (Date.now() - started.current < PATIENCE_MS) {
        renew();
      } else {
        setCode(null);
        setOver('pair_closed');
      }
    }, (code.seconds - RENEW_BEFORE_S) * 1000);
    return () => clearTimeout(timer);
  }, [code, pairing, renew]);

  useEffect(() => { if (pairing) read.current = true; }, [pairing]);

  const isShown = Boolean(code) && !pairing;
  useEffect(() => {
    if (!isShown) return undefined;
    const timer = setInterval(() => useCompanionStore.getState().load(), ASK_MS);
    return () => clearInterval(timer);
  }, [isShown]);

  useEffect(() => { if (!pairing) setTries(null); }, [pairing]);

  const say = async (accept, number) => {
    const phone = pairing;
    setBusy(true);
    try {
      const left = (await answer(accept, number))?.tries ?? null;
      if (left !== null) {
        setTries(left);
        if (left > 0) return;
        setCode(null);
        setOver('pair_closed');
      } else if (accept && inline) onAdded(phone);
      else if (accept) onClose();
    } catch (err) {
      setCode(null);
      setOver(err.code ?? 'remote_off');
    } finally {
      setBusy(false);
    }
  };

  if (inline) {
    const waiting = pairing && !over;
    return (
      <section aria-label={t('companion.qr_title')} className="flex min-h-[176px] items-center gap-4">
        <span className="grid size-[176px] shrink-0 place-items-center overflow-hidden rounded-[20px] bg-white ring-1 ring-border/70">
          {code && <img src={code.picture} alt={t('companion.qr_alt')} className={cn('block size-[164px] transition-opacity', (waiting || over) && 'opacity-15')} />}
        </span>
        <div role="status" className="flex min-w-0 flex-1 flex-col items-start gap-2 text-[12.5px] leading-[18px] text-foreground">
          {waiting ? (
            <NumberForm pairing={pairing} busy={busy} tries={tries} onAccept={(number) => say(true, number)} onRefuse={() => say(false)} />
          ) : over ? <p className="font-semibold">{why(over)}</p> : (
            <>
              <p className="font-semibold">{t('pair.app_scan')}</p>
              <p className="text-[11.5px] leading-[16px] text-muted-foreground">{t('pair.app_scan_help')}</p>
            </>
          )}
          {over && <Button size="sm" variant="outline" onClick={begin}>{t('companion.qr_again')}</Button>}
        </div>
      </section>
    );
  }

  return (
    <section aria-label={t('companion.qr_title')} className="flex flex-col items-start gap-2.5 text-[11.5px] leading-[16px] text-muted-foreground">
      <h3 className="text-[12.5px] font-semibold leading-[17px] text-foreground">{t('companion.qr_title')}</h3>
      <div role="status" className="flex flex-col items-start gap-2.5">
        {pairing && !over ? (
          <NumberForm pairing={pairing} busy={busy} tries={tries} onAccept={(number) => say(true, number)} onRefuse={() => say(false)} />
        ) : (
          <>
            <p>{over ? why(over) : t('companion.qr_scan')}</p>
            {code && <img src={code.picture} alt={t('companion.qr_alt')} width={220} height={220} className="rounded-2xl" />}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {over && <Button size="sm" onClick={begin}>{t('companion.qr_again')}</Button>}
        {!(pairing && !over) && <Button size="sm" variant="ghost" onClick={onClose}>{t('common.kapat')}</Button>}
      </div>
      <p>
        {t('companion.qr_not_adb')}{' '}
        <Button size="2xs" variant="link" onClick={() => useDeviceHubStore.getState().openConnectDialog('add')}>{t('devices.connect_device')}</Button>
      </p>
    </section>
  );
}
