// "Yeni cihaz ekle": the ways to bring a phone in, easiest first.
//
//   Kabloyla başla (önerilen)   the steps on the phone + what this computer sees on the cable right now
//   Kablosuz                    QR code · 6-digit code · go on without the cable (5555)
//
// No shell of its own: the title and the close button belong to the window (devices/ConnectDialog.jsx).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { AlertTriangle, ArrowRight, Cable, CheckCircle2, Hash, LockKeyhole, QrCode, RefreshCw, RotateCw, Smartphone, Wifi, Zap } from 'lucide-react';
import { api } from '../lib/api.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { isWirelessLink } from './connectionStatus.js';
import { usePairingStore } from './pairingStore.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { useCompanionStore } from '../devices/companionStore.js';
import { useDevices } from '../devices/useDevices.js';
import { WAY_APP, wayOf } from '../devices/deviceModel.js';
import AddedPhone from '../devices/AddedPhone.jsx';
import PhonePairQr from '../devices/PhonePairQr.jsx';
import { useWifiSafetyStore } from '../devices/wifiSafety/wifiSafetyStore.js';
import { isPlainTcpPort } from '../devices/wifiSafety/wifiSafetyModel.js';
import { inTauri } from '../lib/isTauri.js';
import { invokeShell } from '../lib/tauriShell.js';
import { useSteadyTrue } from '../ui/useHeldTrue.js';
import { t } from '../i18n/index.js';
import { CARD } from '../flyout/parts.jsx';
import { Kick } from '../ui/Kick.jsx';

// The tray panel's language, one value each: pill fields and ink pill buttons, cards on the ground.
const FIELD = 'h-10 min-w-0 rounded-full bg-muted px-4 font-mono text-[12.5px] text-foreground outline-none transition-shadow duration-150 placeholder:text-muted-foreground focus:ring-2 focus:ring-ring';
const INK = 'flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground outline-none transition-[transform,opacity] duration-150 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
const SOFT = 'flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-muted px-4 text-[12.5px] font-semibold text-foreground outline-none transition-[transform,background-color] duration-150 hover:bg-accent active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring';
const BODY = 'text-[12.5px] leading-[18px] text-foreground';
const HELP = 'text-[11.5px] leading-[16px] text-muted-foreground';
const RENEW_BEFORE_S = 10;      // a new code is asked for this long before the old one stops being listened for
const CODE_HINT_MS = 45_000;    // still not scanned: the way that does not need the phone to be found on the network
const USB_CAUSES_MS = 20_000;   // no phone on the cable for this long: say why that can be

const Spinner = () => <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />;

// ── Themed QR Skeleton ────────────────────────────────────────────────────────
function QrCodeSkeleton() {
  return (
    <div className="flex flex-col items-center justify-center gap-2.5 w-full py-1">
      <div className="relative size-[180px] rounded-[20px] bg-muted p-3 flex flex-col justify-between overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/[0.04] to-transparent animate-shimmer" />
        <div className="flex justify-between w-full">
          <div className="size-10 rounded-md border-4 border-primary/30 bg-primary/10 p-1 flex items-center justify-center">
            <div className="size-3.5 rounded-xs bg-primary/50" />
          </div>
          <div className="size-10 rounded-md border-4 border-primary/30 bg-primary/10 p-1 flex items-center justify-center">
            <div className="size-3.5 rounded-xs bg-primary/50" />
          </div>
        </div>
        <div className="grid grid-cols-6 gap-1.5 px-1">
          {[...Array(18)].map((_, i) => (
            <div
              key={i}
              className={`size-2 rounded-xs ${i % 2 === 0 ? 'bg-foreground/10' : 'bg-primary/20'}`}
            />
          ))}
        </div>
        <div className="flex justify-between items-end w-full">
          <div className="size-10 rounded-md border-4 border-primary/30 bg-primary/10 p-1 flex items-center justify-center">
            <div className="size-3.5 rounded-xs bg-primary/50" />
          </div>
          <div className="flex flex-col gap-1 items-end">
            <div className="h-2 w-10 rounded bg-foreground/8" />
            <div className="h-2 w-7 rounded bg-foreground/6" />
          </div>
        </div>
        {/* scanning line */}
        <div className="absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent opacity-60 animate-scanline pointer-events-none" />
      </div>
      <div className="flex flex-col items-center gap-2 w-full max-w-[220px]">
        <div className="relative h-2.5 w-4/5 rounded-md bg-foreground/[0.05] overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/10 to-transparent animate-shimmer" />
        </div>
        <div className="relative h-2 w-3/5 rounded-md bg-foreground/[0.04] overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/10 to-transparent animate-shimmer" />
        </div>
      </div>
    </div>
  );
}

// ── Kabloyla ─────────────────────────────────────────────────────────────────
/** What the cable carries right now, as a sentence. The state comes from adb's own list (deviceModel.usbState). */
const USB_TEXT = {
  ready: () => [t('pair.usb_ready'), t('pair.usb_ready_help')],
  unauthorized: () => [t('pair.usb_allow'), t('pair.usb_allow_help')],
  'no-permission': () => [t('pair.usb_no_permission'), t('devices.hint_no_permission')],
  offline: () => [t('pair.usb_offline'), t('pair.usb_offline_help')],
  none: () => [t('pair.usb_waiting'), t('pair.usb_waiting_help')],
};

export function CableMethod({ usb = 'none' }) {
  const long = useSteadyTrue(usb === 'none', USB_CAUSES_MS);
  const [title, help] = (USB_TEXT[usb] || USB_TEXT.none)();
  const waiting = usb === 'none';
  const attention = usb === 'unauthorized' || usb === 'no-permission' || usb === 'offline';
  return (
    <>
      <div role="status" data-usb={usb} className={cn(CARD, 'flex items-start gap-3 p-3', attention && 'ring-1 ring-warning/50')}>
        <span className={cn('relative grid size-10 shrink-0 place-items-center rounded-full', waiting ? 'text-info' : attention ? 'bg-warning/12 text-warning' : 'bg-primary text-primary-foreground')}>
          {waiting && <span className="device-await absolute inset-0 rounded-full" aria-hidden="true" />}
          <Kick on={!waiting}>
            {waiting ? <Cable className="size-[18px]" strokeWidth={1.8} /> : attention ? <Smartphone className="size-[18px]" strokeWidth={1.8} /> : <CheckCircle2 className="size-[18px]" strokeWidth={2} />}
          </Kick>
        </span>
        <div className="min-w-0">
          <p className={cn('font-semibold text-foreground', attention ? 'text-[15px] leading-5' : 'text-[12.5px] leading-[18px]')}>{title}</p>
          <p className={HELP}>{help}</p>
          {long && (
            <ul className={cn(HELP, 'mt-1.5 list-disc space-y-0.5 pl-4')}>
              <li>{t('pair.usb_cause_off')}</li>
              <li>{t('pair.usb_cause_cable')}</li>
              <li>{t('pair.usb_cause_driver')}</li>
            </ul>
          )}
        </div>
      </div>

      <ol className="flex flex-col gap-1.5">
        {[
          { title: t('pair.step_dev'), help: t('pair.step_dev_help'), art: <SevenTaps /> },
          { title: t('pair.step_usb'), help: t('pair.step_usb_help') },
          { title: t('pair.step_plug'), help: t('pair.step_plug_help') },
        ].map((step, i) => (
          <li key={step.title} className={cn(CARD, 'flex items-start gap-3 p-3')}>
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[11.5px] font-bold tabular-nums text-foreground">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className={cn(BODY, 'font-semibold')}>{step.title}</p>
              <p className={HELP}>{step.help}</p>
              {step.art}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** The one step nobody finds alone: the "Build number" row of the phone's settings, tapped seven times. */
function SevenTaps() {
  return (
    <div aria-hidden="true" className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-muted px-3 py-2">
      <span className="min-w-0 truncate text-[11.5px] font-semibold text-foreground">{t('pair.build_number')}</span>
      <span className="flex shrink-0 gap-1">
        {Array.from({ length: 7 }, (_, i) => (
          <motion.span
            key={i}
            className="size-2 rounded-full bg-primary"
            initial={{ opacity: 0.18, scale: 0.8 }}
            animate={{ opacity: [0.18, 1, 1, 0.18], scale: [0.8, 1.15, 1, 0.8] }}
            transition={{ duration: 3.5, times: [0, 0.06, 0.8, 1], delay: i * 0.22, repeat: Infinity, repeatDelay: 1.2 }}
          />
        ))}
      </span>
    </div>
  );
}

// ── QR kodu ──────────────────────────────────────────────────────────────────
function QrMethod({ onUseCode }) {
  const [code, setCode] = useState(null);     // { service, dataUrl, expiresInS }
  const [error, setError] = useState(null);
  const [showCodeHint, setShowCodeHint] = useState(false);
  const asked = useRef(0);
  const live = usePairingStore();
  const state = code && live.service === code.service ? live.state : 'waiting';

  // Backend QrPayload: { service_name, password, text, expires_in_s }; `text` is what the phone reads.
  // The code on screen stays until its successor is there; an answer that arrives after a newer request is dropped.
  const fetchQr = useCallback(async () => {
    const mine = ++asked.current;
    setError(null);
    try {
      const res = await api.post('/api/pairing/qr');
      if (!res?.service_name || !res.password || !res.text) throw new Error(t('wireless.gecerli_eslestirme_verisi_alinamadi'));
      const dataUrl = await QRCode.toDataURL(res.text, { width: 200, margin: 1, color: { dark: '#000000', light: '#ffffff' } });
      if (mine === asked.current) setCode({ service: res.service_name, dataUrl, expiresInS: res.expires_in_s ?? 300 });
    } catch (err) {
      if (mine !== asked.current) return;
      console.warn('[OpenDeX Wireless 📡] QR kodu oluşturulamadı:', err);
      setError(String(err?.detail || err?.message || err));
    }
  }, []);

  useEffect(() => {
    fetchQr();
    return () => { asked.current += 1; };
  }, [fetchQr]);

  // Renewed before it dies, for as long as it is looked at. Never once the phone has read it: a new code would cancel the
  // pairing that is under way.
  useEffect(() => {
    if (!code || state !== 'waiting') return undefined;
    const timer = window.setTimeout(fetchQr, Math.max(1, code.expiresInS - RENEW_BEFORE_S) * 1000);
    return () => window.clearTimeout(timer);
  }, [code, state, fetchQr]);

  const shown = Boolean(code) && !error;
  useEffect(() => {
    if (!shown || state !== 'waiting') { setShowCodeHint(false); return undefined; }
    const timer = window.setTimeout(() => setShowCodeHint(true), CODE_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [shown, state]);

  const dead = state === 'expired' || state === 'failed';
  const busy = state === 'scanned' || state === 'connected';
  return (
    <>
      <p className={cn(BODY, 'px-1')}>{t('pair.qr_path')}</p>
      <div className="flex flex-col items-center gap-2.5 py-0.5">
        {error ? (
          <div className={cn(CARD, 'flex w-full flex-col items-center gap-2 p-4')}>
            <AlertTriangle className="size-5 text-warning" strokeWidth={1.8} />
            <p className={cn(BODY, 'font-semibold')}>{t('pair.qr_not_made')}</p>
            <p className={cn(HELP, 'text-center')}>{error}</p>
            <button type="button" onClick={fetchQr} className={INK}><RotateCw className="size-3.5" />{t('startup.yeniden_dene')}</button>
          </div>
        ) : !code ? (
          <QrCodeSkeleton />
        ) : (
          <>
            <motion.div
              key={code.dataUrl + code.service}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: dead || busy ? 0.25 : 1, scale: 1 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-[20px] bg-white p-2.5 shadow-xs ring-1 ring-border/70"
            >
              <img src={code.dataUrl} alt={t('wireless.opendex_wireless_pairing_qr')} className="block size-[168px] rounded-lg" />
            </motion.div>
            <div role="status" className="flex min-h-10 flex-col items-center justify-center gap-2 text-center">
              {busy && <span className={cn(BODY, 'flex items-center gap-2 font-semibold')}><Spinner />{t('pair.qr_scanned')}</span>}
              {dead && (
                <>
                  <span className={cn(BODY, 'font-semibold')}>
                    {state === 'expired' ? t('pair.qr_expired') : live.reason === 'connect' ? t('pair.qr_failed_connect') : t('pair.qr_failed')}
                  </span>
                  <span className="flex gap-2">
                    <button type="button" onClick={fetchQr} className={INK}>{t('pair.qr_new')}</button>
                    <button type="button" onClick={onUseCode} className={SOFT}>{t('pair.tab_code')}</button>
                  </span>
                </>
              )}
              {!busy && !dead && <RefreshButton onClick={fetchQr} />}
            </div>
          </>
        )}
      </div>
      <AnimatePresence>
        {showCodeHint && (
          <motion.button
            type="button"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            onClick={onUseCode}
            className="flex w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-2xl bg-warning/10 px-3 py-2.5 text-left outline-none ring-1 ring-warning/30 transition-colors hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <AlertTriangle className="size-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 text-[11.5px] leading-[16px] text-foreground">{t('pair.qr_hint')}</span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
          </motion.button>
        )}
      </AnimatePresence>
    </>
  );
}

// ── 6 haneli kod ─────────────────────────────────────────────────────────────
/** The phone's address, filled in when this computer can tell it. */
function useDetectedIp(initial = '') {
  const [ip, setIp] = useState(initial);
  useEffect(() => {
    api.get('/api/pairing/detected-ip').then((res) => { if (res?.ip) setIp((now) => now || res.ip); }).catch(() => {});
  }, []);
  return [ip, setIp];
}

export function PairingCodeEntry() {
  const [ip, setIp] = useDetectedIp();
  const [pairPort, setPairPort] = useState('');
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [busy, setBusy] = useState(false);
  const [needsPort, setNeedsPort] = useState(false);
  const [connectPort, setConnectPort] = useState('');
  const pushToast = useSystemStore((s) => s.pushToast);
  const digitInputRefs = useRef([]);

  const handleDigitChange = (index, value) => {
    const clean = value.replace(/\D/g, '');
    const next = [...digits];
    if (clean.length > 1) {
      clean.slice(0, 6 - index).split('').forEach((c, i) => { next[index + i] = c; });
      setDigits(next);
      digitInputRefs.current[Math.min(5, index + clean.length)]?.focus();
      return;
    }
    next[index] = clean;
    setDigits(next);
    if (clean && index < 5) digitInputRefs.current[index + 1]?.focus();
  };

  // One request: pairs, finds the phone's own connect port on the network and connects. The port is only asked for when the
  // network does not let the phone be found (`needs_port`).
  const pair = async (e) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length !== 6) { pushToast(t('wireless.lutfen_6_haneli_kodu_tam_girin')); return; }
    setBusy(true);
    try {
      const res = await api.post('/api/pairing/pair-code', { ip, port: Number(pairPort), pairing_code: code });
      if (res?.status !== 'connected') setNeedsPort(true);
    } catch (err) {
      pushToast(err?.detail || t('pair.code_failed'));
    } finally {
      setBusy(false);
    }
  };

  const connect = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/api/pairing/manual', { ip, port: Number(connectPort) });
    } catch (err) {
      pushToast(err?.detail || t('pair.port_failed'));
    } finally {
      setBusy(false);
    }
  };

  if (needsPort) {
    return (
      <motion.form initial={{ opacity: 0 }} animate={{ opacity: 1 }} onSubmit={connect} className="flex w-full flex-col gap-3">
        <p className={cn(BODY, 'flex items-center gap-2 font-semibold')}><CheckCircle2 className="size-4 shrink-0 text-status-active" />{t('pair.paired_one_more')}</p>
        <p className={HELP}>{t('pair.port_where')}</p>
        <div className="flex w-full items-center gap-2">
          <span className="flex h-10 shrink-0 items-center rounded-full bg-muted/60 px-4 font-mono text-[12.5px] text-muted-foreground">{ip} :</span>
          <input
            value={connectPort}
            onChange={(e) => setConnectPort(e.target.value)}
            aria-label={t('wireless.baglanti_portu')}
            inputMode="numeric"
            autoComplete="off"
            placeholder={t('wireless.baglanti_portu')}
            required
            autoFocus
            pattern="\d+"
            className={cn(FIELD, 'flex-1')}
          />
          <button type="submit" disabled={busy} className={INK}>{busy ? <Spinner /> : <ArrowRight className="size-3.5" />}{busy ? t('common.baglaniyor') : t('common.baglan')}</button>
        </div>
        <p className={HELP}>{t('pair.port_missing')}</p>
      </motion.form>
    );
  }

  return (
    <form onSubmit={pair} className="flex w-full flex-col gap-3">
      <p className={BODY}>{t('pair.code_path')}</p>
      <div className="flex items-center gap-2">
        <input
          value={ip}
          onChange={(e) => setIp(e.target.value)}
          aria-label={t('wireless.ip_192_168_1_105')}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('wireless.ip_192_168_1_105')}
          required
          className={cn(FIELD, 'flex-1')}
        />
        <input
          value={pairPort}
          onChange={(e) => setPairPort(e.target.value)}
          aria-label={t('wireless.esleme_portu')}
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('wireless.esleme_portu')}
          required
          pattern="\d+"
          className={cn(FIELD, 'w-32')}
        />
      </div>
      <div className="flex items-center justify-center gap-2">
        {digits.map((val, idx) => (
          <input
            key={idx}
            ref={(el) => { digitInputRefs.current[idx] = el; }}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label={t('wireless.kod_hanesi', { n: idx + 1 })}
            maxLength={6}
            value={val}
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Backspace' && !digits[idx] && idx > 0) digitInputRefs.current[idx - 1]?.focus(); }}
            className={cn('size-11 rounded-2xl text-center font-mono text-[15px] font-bold text-foreground outline-none transition-[background-color,box-shadow] duration-150 focus:ring-2 focus:ring-ring', val ? 'bg-card shadow-xs ring-1 ring-border/70' : 'bg-muted')}
          />
        ))}
      </div>
      <button type="submit" disabled={busy} className={cn(INK, 'w-full')}>{busy ? <><Spinner />{t('common.baglaniyor')}</> : <>{t('pair.code_submit')}<ArrowRight className="size-3.5" /></>}</button>
    </form>
  );
}

// ── Kablodan devam et (5555) · adresle bağlan ─────────────────────────────────
export function ManualIpEntry() {
  const [ip, setIp] = useDetectedIp();
  const [port, setPort] = useState('');
  const [busy, setBusy] = useState(false);
  const [tcpipBusy, setTcpipBusy] = useState(false);
  const pushToast = useSystemStore((s) => s.pushToast);
  // `adb tcpip` runs over the bound USB session: with no session (or a wireless one) the button would only fail with 409.
  const usbSession = useSystemStore((s) => s.connectionState === 'connected' && !isWirelessLink(s.devices));

  // 5555 has no password: the network is looked at and the user decides every time (go on · use a pairing code · leave).
  const allowed = async () => {
    const decision = await useWifiSafetyStore.getState().decide();
    if (decision === 'pair') useDeviceHubStore.getState().openConnectDialog('add', 'code');
    return decision === 'continue';
  };

  const switchTcpip = async () => {
    setTcpipBusy(true);
    try {
      if (!(await allowed())) return;
      const res = await api.post('/api/device/tcpip?port=5555');
      pushToast(res?.message || t('wireless.tcp_5555_modu_aktif'));
      setPort('5555');
    } catch (err) {
      pushToast(err?.detail || t('wireless.usb_bagli_cihaz_bulunamadi'));
    } finally {
      setTcpipBusy(false);
    }
  };

  const connect = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (isPlainTcpPort(port, useDeviceHubStore.getState().port) && !(await allowed())) return;
      await api.post('/api/pairing/manual', { ip, port: Number(port) });
      pushToast(t('wireless.baglanti_kuruluyor'));
    } catch (err) {
      pushToast(err?.detail || t('wireless.baglanti_basarisiz_ip_port_veya'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full flex-col gap-2.5">
      <div className={cn(CARD, 'flex flex-col gap-2.5 p-3')}>
        <div>
          <p className={cn(BODY, 'font-semibold')}>{t('pair.keep_wireless')}</p>
          <p className={HELP}>{t('pair.keep_wireless_help')}</p>
        </div>
        <button type="button" onClick={switchTcpip} disabled={tcpipBusy || !usbSession} data-tooltip={t('wifisafety.tooltip_5555')} className={cn(INK, 'w-full')}>
          {tcpipBusy ? <Spinner /> : <Zap className="size-3.5" />}{tcpipBusy ? t('pair.keep_wireless_busy') : t('pair.keep_wireless_do')}
        </button>
        {!usbSession && <p className={HELP}>{t('devices.tcpip_needs_usb')}</p>}
      </div>
      <form onSubmit={connect} className={cn(CARD, 'flex flex-col gap-2.5 p-3')}>
        <p className={cn(BODY, 'font-semibold')}>{t('pair.by_address')}</p>
        <div className="flex w-full items-center gap-2">
          <input value={ip} onChange={(e) => setIp(e.target.value)} aria-label={t('wireless.ip_192_168_1_105')} inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="192.168.1.105" required className={cn(FIELD, 'flex-1')} />
          <input value={port} onChange={(e) => setPort(e.target.value)} aria-label={t('wireless.port')} inputMode="numeric" autoComplete="off" placeholder={t('wireless.port')} required pattern="\d+" className={cn(FIELD, 'w-20')} />
          <button type="submit" disabled={busy} className={INK}>{busy ? <Spinner /> : <ArrowRight className="size-3.5" />}{busy ? t('common.baglaniyor') : t('common.baglan')}</button>
        </div>
      </form>
    </div>
  );
}

// ── OpenDeX uygulamasıyla ─────────────────────────────────────────────────────
/** The encrypted line of the phone app: what is missing before it can carry the phone here, and one button once nothing is. */
export function AppMethod() {
  const phones = useCompanionStore((s) => s.status?.phones);
  const { all } = useDevices();
  const busy = useDeviceHubStore((s) => s.busy);
  const [again, setAgain] = useState(false);
  const [added, setAdded] = useState(null);      // the phone that was added just now, and is on its way here
  // One that was added by QR code and never seen over adb is not known to be any phone here; it only matters while it is alone.
  const named = (phones ?? []).filter((phone) => phone.android_id);
  const newcomers = (phones ?? []).filter((phone) => !phone.android_id && phone.connected);
  const paired = newcomers.length + named.length ? [...newcomers, ...named] : (phones ?? []).slice(0, 1);
  const isOn = all.some((g) => g.active && g.androidId && wayOf(g.activeLink) === WAY_APP && named.some((phone) => phone.android_id === g.androidId));
  if (added) return <div className={CARD}><AddedPhone key={added.phone} phone={added} onOther={() => { setAdded(null); setAgain(true); }} /></div>;
  return (
    <>
    {paired.length > 0 && <ul className="flex flex-col gap-1.5">
      {paired.map((phone) => {
        const group = all.find((g) => phone.android_id && g.androidId === phone.android_id)
          || { key: `id:${phone.android_id || phone.phone}`, androidId: phone.android_id, active: false, links: [] };
        const on = group.active && wayOf(group.activeLink) === WAY_APP;
        const live = group.links.some((link) => link.state === 'device');
        const can = !on && (phone.connected || (Boolean(phone.android_id) && live));
        const working = busy?.key === group.key && busy.action === 'switch-app';
        return (
          <li key={phone.phone} className={cn(CARD, 'flex items-center gap-3 p-3')}>
            <span className={cn('grid size-10 shrink-0 place-items-center rounded-full', on || can ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
              <LockKeyhole className="size-[18px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn(BODY, 'truncate font-semibold')}>{group.name || phone.name || phone.model}</p>
              <p className={HELP}>{on ? t('pair.app_on') : can ? t('pair.app_ready') : phone.android_id ? t('devices.app_open_it') : t('pair.app_step_cable')}</p>
            </div>
            {can && (
              <button type="button" disabled={Boolean(busy)} onClick={() => (phone.android_id ? useDeviceHubStore.getState().connectByApp(group) : setAdded({ phone: phone.phone, model: phone.model, known: false }))} className={INK}>
                {working ? <Spinner /> : null}{working ? t('common.baglaniyor') : t('common.baglan')}
              </button>
            )}
          </li>
        );
      })}
    </ul>}
    {/* Whoever is connected has nothing to scan: a code there would look like a step that is still missing. */}
    {isOn && !again ? (
      <div className={cn(CARD, 'flex flex-col items-start gap-3 p-4')}>
        <div className="flex flex-col gap-1">
          <p className={cn(BODY, 'font-semibold')}>{t('pair.again_title')}</p>
          <p className={HELP}>{t('pair.again_help')}</p>
        </div>
        <button type="button" onClick={() => setAgain(true)} className={SOFT}>{t('pair.again')}</button>
      </div>
    ) : <div className={cn(CARD, 'p-3')}><PhonePairQr inline onAdded={setAdded} /></div>}
    </>
  );
}

// ── Ağ uyarısı ───────────────────────────────────────────────────────────────
/** Only where it is true: Windows calls the network public (its firewall then hides the phone), or the phone is the hotspot. */
function NetworkWarning({ hasApp }) {
  const [seen, setSeen] = useState(null);
  useEffect(() => {
    let alive = true;
    useWifiSafetyStore.getState().look().then((a) => { if (alive) setSeen(a); });
    return () => { alive = false; };
  }, []);
  const isPublic = Boolean(seen?.reasons?.includes('public_profile'));
  const phoneHosts = seen?.host === 'phone';
  if (!isPublic && !phoneHosts) return null;
  return (
    <div role="note" className="flex items-start gap-2.5 rounded-2xl bg-warning/10 p-3 ring-1 ring-warning/30">
      <AlertTriangle className="mt-px size-4 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <p className={cn(BODY, 'font-semibold')}>{phoneHosts ? t('pair.net_hotspot') : t('pair.net_public')}</p>
        <p className={HELP}>{phoneHosts ? (hasApp ? t('pair.net_hotspot_app') : t('pair.net_hotspot_help')) : t('pair.net_public_help')}</p>
        {isPublic && !phoneHosts && inTauri() && (
          <button type="button" onClick={() => invokeShell('open_network_settings')} className={cn(SOFT, 'mt-2 h-8')}>{t('pair.net_open')}</button>
        )}
      </div>
    </div>
  );
}

// ── Seçim ────────────────────────────────────────────────────────────────────
/** A row of tiles, the chosen one carries the ink; it slides to the next one pressed. */
function Tiles({ id, label, tiles, value, onChange }) {
  return (
    <LayoutGroup id={id}>
      <div role="group" aria-label={label} className="grid shrink-0 gap-1.5" style={{ gridTemplateColumns: `repeat(${tiles.length > 3 ? 2 : tiles.length}, minmax(0, 1fr))` }}>
        {tiles.map(({ id: key, label: text, desc, icon: Icon, tip }) => {
          const active = value === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onChange(key)}
              aria-pressed={active}
              data-tooltip={tip}
              className={cn(
                'group relative flex min-w-0 cursor-pointer flex-col items-start justify-center rounded-2xl px-3 py-2.5 text-left outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                active ? 'z-10 text-primary-foreground' : 'z-0 bg-muted hover:bg-accent',
              )}
            >
              {active && <motion.span layoutId={`${id}-ink`} aria-hidden="true" className="absolute inset-0 rounded-2xl bg-primary" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
              <span className="relative flex max-w-full items-center gap-1.5">
                <Kick on={active}><Icon className={cn('size-4 shrink-0', !active && 'text-muted-foreground')} strokeWidth={1.9} /></Kick>
                <span className="truncate text-[12.5px] font-semibold leading-[18px]">{text}</span>
              </span>
              {desc && <span className={cn('relative max-w-full truncate text-[11.5px] leading-[16px]', active ? 'text-primary-foreground/75' : 'text-muted-foreground')}>{desc}</span>}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}

const WIRELESS = ['app', 'qr', 'code', 'ip'];

export default function PairingMethods({ className, usb = 'none' }) {
  // The Wi-Fi safety dialog sends people here ("connect with a pairing code"): show that method.
  const requested = useDeviceHubStore((s) => s.pairingTab);
  const [how, setHow] = useState(requested?.id ? 'wireless' : 'cable');
  const hasApp = useCompanionStore((s) => Boolean(s.status?.supported));
  const [method, setMethod] = useState(WIRELESS.includes(requested?.id) ? requested.id : null);
  const shown = method ?? (hasApp ? 'app' : 'qr');
  useEffect(() => {
    if (!requested?.id) return;
    setHow('wireless');
    if (WIRELESS.includes(requested.id)) setMethod(requested.id);
  }, [requested]);

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <Tiles
        id="pairing-how"
        label={t('devices.add_new_device')}
        value={how}
        onChange={setHow}
        tiles={[
          { id: 'cable', label: t('pair.how_cable'), desc: t('pair.how_cable_desc'), icon: Cable },
          { id: 'wireless', label: t('pair.how_wireless'), desc: t('pair.how_wireless_desc'), icon: Wifi },
        ]}
      />
      {/* The tiles stay where they are; only what is under them changes, and scrolls where it is longer. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {how === 'cable' ? (
          <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pb-1"><CableMethod usb={usb} /></div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            <Tiles
              id="pairing-methods"
              label={t('pair.how_wireless')}
              value={shown}
              onChange={setMethod}
              tiles={[
                ...(hasApp ? [{ id: 'app', label: t('pair.tab_app'), icon: LockKeyhole }] : []),
                { id: 'qr', label: t('pair.tab_qr'), icon: QrCode },
                { id: 'code', label: t('pair.tab_code'), icon: Hash },
                { id: 'ip', label: t('pair.tab_5555'), icon: Zap, tip: t('wifisafety.tooltip_5555') },
              ]}
            />
            <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pb-1">
            {shown !== 'app' && <NetworkWarning hasApp={hasApp} />}
            {shown === 'app' && <AppMethod />}
            {shown === 'qr' && <QrMethod onUseCode={() => setMethod('code')} />}
            {shown === 'code' && <PairingCodeEntry />}
            {shown === 'ip' && <ManualIpEntry />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** "Refresh the code": the arrows give a full turn each press. */
function RefreshButton({ onClick }) {
  const [turns, setTurns] = useState(0);
  return (
    <button
      type="button"
      onClick={() => { setTurns((n) => n + 1); onClick(); }}
      className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <motion.span className="grid" animate={{ rotate: turns * 360 }} transition={{ type: 'spring', stiffness: 220, damping: 20 }}>
        <RefreshCw className="size-3.5" strokeWidth={2} />
      </motion.span>
      <span>{t('wireless.kodu_yenile')}</span>
    </button>
  );
}
