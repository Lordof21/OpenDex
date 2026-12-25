// The phone app is paired without a cable: the phone reads a QR code from this screen, both show the same four digits, and the
// user agrees here. Not the QR code of the connect dialog, which is for adb; the text says so and leads there.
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
const PATIENCE_MS = 5 * 60_000;     // nobody has read it for this long: nobody is there

const answer = (accept) => api.post('/api/companion/qr/answer', { accept });

/** `inline`: a part of the connect window, beside its own words: the picture on the left, no title and nothing to close. */
export default function PhonePairQr({ onClose, inline = false }) {
  const pairing = useCompanionStore((s) => s.status?.pairing ?? null);
  const [code, setCode] = useState(null);           // { picture, seconds }
  const [over, setOver] = useState(null);           // why there is no code any more
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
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

  const say = async (accept) => {
    setBusy(true);
    try {
      await answer(accept);
      if (accept && inline) setDone(true);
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
          {code && <img src={code.picture} alt={t('companion.qr_alt')} className={cn('block size-[164px] transition-opacity', (waiting || over || done) && 'opacity-15')} />}
        </span>
        <div role="status" className="flex min-w-0 flex-1 flex-col items-start gap-2 text-[12.5px] leading-[18px] text-foreground">
          {done ? <p className="font-semibold">{t('pair.app_added')}</p> : waiting ? (
            <>
              <p className="font-semibold">{pairing.model}</p>
              <p className="font-mono text-[32px] font-semibold leading-9 tracking-[0.12em]">{pairing.code}</p>
              <p className="text-[11.5px] leading-[16px] text-muted-foreground">{t('companion.qr_compare')}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" loading={busy} onClick={() => say(true)}>{t('companion.qr_accept')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => say(false)}>{t('companion.qr_refuse')}</Button>
              </div>
            </>
          ) : over ? <p className="font-semibold">{why(over)}</p> : (
            <>
              <p className="font-semibold">{t('pair.app_scan')}</p>
              <p className="text-[11.5px] leading-[16px] text-muted-foreground">{t('pair.app_scan_help')}</p>
            </>
          )}
          {(done || over) && <Button size="sm" variant="outline" onClick={() => { setDone(false); begin(); }}>{t('companion.qr_again')}</Button>}
        </div>
      </section>
    );
  }

  return (
    <section aria-label={t('companion.qr_title')} className="flex flex-col items-start gap-2.5 text-[11.5px] leading-[16px] text-muted-foreground">
      <h3 className="text-[12.5px] font-semibold leading-[17px] text-foreground">{t('companion.qr_title')}</h3>
      <div role="status" className="flex flex-col items-start gap-2.5">
        {pairing && !over ? (
          <>
            <p className="text-[12.5px] font-semibold text-foreground">{pairing.model}</p>
            <p className="font-mono text-[32px] font-semibold leading-9 tracking-[0.12em] text-foreground">{pairing.code}</p>
            <p>{t('companion.qr_compare')}</p>
          </>
        ) : (
          <>
            <p>{over ? why(over) : t('companion.qr_scan')}</p>
            {code && <img src={code.picture} alt={t('companion.qr_alt')} width={220} height={220} className="rounded-2xl" />}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {pairing && !over && (
          <>
            <Button size="sm" loading={busy} onClick={() => say(true)}>{t('companion.qr_accept')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => say(false)}>{t('companion.qr_refuse')}</Button>
          </>
        )}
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
