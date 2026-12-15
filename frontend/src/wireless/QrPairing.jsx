import React, { useEffect, useState, useRef, useCallback } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  QrCode,
  Hash,
  CheckCircle2,
  ArrowRight,
  RefreshCw,
  Zap,
  AlertCircle,
  ShieldCheck,
  ChevronDown,
  Wifi,
  Smartphone,
  RotateCw,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { isWirelessLink } from './connectionStatus.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { useWifiSafetyStore } from '../devices/wifiSafety/wifiSafetyStore.js';
import { isPlainTcpPort } from '../devices/wifiSafety/wifiSafetyModel.js';
import { t } from '../i18n/index.js';
import { CARD } from '../flyout/parts.jsx';
import { Kick } from '../ui/Kick.jsx';

// The tray panel's language, one value each: pill fields and ink pill buttons, cards on the ground, a pill strip for a one-line hint.
const FIELD = 'h-9 min-w-0 rounded-full bg-muted px-4 font-mono text-[11.5px] text-foreground outline-none transition-shadow duration-150 placeholder:text-muted-foreground focus:ring-2 focus:ring-ring';
const INK = 'flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary text-[11.5px] font-semibold text-primary-foreground outline-none transition-[transform,opacity] duration-150 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
const NOTE = cn(CARD, 'p-3 text-[10.5px] leading-relaxed text-muted-foreground');
const NOTE_TITLE = 'mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-foreground';
const STRIP = 'flex items-center gap-2 rounded-full bg-muted px-3 py-1.5';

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

// ── Manual IP / TCP 5555 ──────────────────────────────────────────────────────
export function ManualIpEntry({ initialIp = '' }) {
  const [ip, setIp] = useState(initialIp);
  const [port, setPort] = useState('');
  const [busy, setBusy] = useState(false);
  const [tcpipBusy, setTcpipBusy] = useState(false);
  const pushToast = useSystemStore((s) => s.pushToast);
  // `adb tcpip` runs over the bound USB session: with no session (or a wireless one) the button would only fail with 409.
  const usbSession = useSystemStore((s) => s.connectionState === 'connected' && !isWirelessLink(s.devices));

  useEffect(() => {
    if (!ip) {
      api.get('/api/pairing/detected-ip')
        .then((res) => { if (res?.ip) setIp(res.ip); })
        .catch(() => {});
    }
  }, [ip]);

  // Ağ incelemesi önceden ısıtılır: tıklama anında bekleme olmasın (wifiSafety/).
  useEffect(() => { useWifiSafetyStore.getState().warm(); }, []);

  const switchTcpip = async () => {
    setTcpipBusy(true);
    try {
      // 5555 şifresizdir: kullanıcı her seferinde karar verir (eşleştirme koduna geç · devam · vazgeç).
      const decision = await useWifiSafetyStore.getState().decide();
      if (decision === 'pair') {
        useDeviceHubStore.getState().openConnectDialog('add', 'code');
        return;
      }
      if (decision !== 'continue') return;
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
      // ip:5555 de şifresiz kapıdır: ağ incelenir, karar penceresi her seferinde çıkar (eşleştirme kodunun TLS kapısı için çıkmaz).
      if (isPlainTcpPort(port, useDeviceHubStore.getState().port)) {
        const decision = await useWifiSafetyStore.getState().decide();
        if (decision === 'pair') {
          useDeviceHubStore.getState().openConnectDialog('add', 'code');
          return;
        }
        if (decision !== 'continue') return;
      }
      await api.post('/api/pairing/manual', { ip, port: Number(port) });
      pushToast(t('wireless.baglanti_kuruluyor'));
    } catch (err) {
      pushToast(err.detail || t('wireless.baglanti_basarisiz_ip_port_veya'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 w-full">
      {/* Quick 5555 banner */}
      <div className={cn(CARD, 'p-3')}>
        <div className="flex items-center gap-2 mb-1.5">
          <Zap className="size-3.5 shrink-0 text-primary" />
          <span className="text-[11.5px] font-semibold text-foreground">{t('wireless.en_hizli_yontem_tek_tikla_kablosuz')}</span>
        </div>
        <p className="text-[10.5px] text-muted-foreground leading-relaxed mb-3">
          {t('wireless.telefonu_usb_ile_1_saniye_takin_ve')}
        </p>
        <button
          type="button"
          onClick={switchTcpip}
          disabled={tcpipBusy || !usbSession}
          data-tooltip={t('wifisafety.tooltip_5555')}
          className={cn(INK, 'w-full')}
        >
          {tcpipBusy ? (
            <span className="size-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
          ) : (
            <Zap className="size-3.5" />
          )}
          <span>{tcpipBusy ? t('wireless.5555_modu_etkinlestiriliyor') : t('wireless.usb_ile_5555_modunu_etkinlestir')}</span>
        </button>
        {!usbSession && (
          <p className="mt-2 text-[10px] leading-snug text-muted-foreground">{t('devices.tcpip_needs_usb')}</p>
        )}
      </div>

      {/* Manuel IP */}
      <div className={cn(CARD, 'p-3')}>
        <p className="text-[10.5px] text-muted-foreground mb-2.5">
          {t('wireless.veya_ip_ve_port_bilgilerini_manuel')}
        </p>
        <form onSubmit={connect} className="flex items-center gap-2 w-full">
          <input
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            aria-label={t('wireless.ip_192_168_1_105')}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="192.168.1.105"
            required
            className={cn(FIELD, 'flex-1')}
          />
          <input
            value={port}
            onChange={(e) => setPort(e.target.value)}
            aria-label={t('wireless.port')}
            inputMode="numeric"
            autoComplete="off"
            placeholder={t('wireless.port')}
            required
            pattern="\d+"
            className={cn(FIELD, 'w-24')}
          />
          <button
            type="submit"
            disabled={busy}
            className={cn(INK, 'px-4')}
          >
            {busy ? <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" /> : <ArrowRight className="size-3.5" />}
            <span>{busy ? t('common.baglaniyor') : t('common.baglan')}</span>
          </button>
        </form>
      </div>

      {/* 5555 avantaj ipucu */}
      <div className={cn(NOTE, 'bg-transparent shadow-none')}>
        <span className={NOTE_TITLE}>
          <ShieldCheck className="size-3.5 inline text-primary" /> {' '}{t('wireless.neden_5555_modu')}
        </span>
        {t('wireless.dinamik_port_veya_esleme_kodlariyla')}
      </div>
    </div>
  );
}

// ── 6-Digit PIN Pairing ───────────────────────────────────────────────────────
export function PairingCodeEntry() {
  const [ip, setIp] = useState('');
  const [pairPort, setPairPort] = useState('');
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [busy, setBusy] = useState(false);
  const [paired, setPaired] = useState(false);
  const [connectPort, setConnectPort] = useState('');
  const [connectBusy, setConnectBusy] = useState(false);
  const pushToast = useSystemStore((s) => s.pushToast);
  const digitInputRefs = useRef([]);

  useEffect(() => {
    if (!ip) {
      api.get('/api/pairing/detected-ip')
        .then((res) => { if (res?.ip) setIp(res.ip); })
        .catch(() => {});
    }
  }, [ip]);

  const handleDigitChange = (index, value) => {
    const clean = value.replace(/\D/g, '');
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      const newDigits = [...digits];
      chars.forEach((c, i) => { if (index + i < 6) newDigits[index + i] = c; });
      setDigits(newDigits);
      digitInputRefs.current[Math.min(5, index + chars.length)]?.focus();
      return;
    }
    const newDigits = [...digits];
    newDigits[index] = clean;
    setDigits(newDigits);
    if (clean && index < 5) digitInputRefs.current[index + 1]?.focus();
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0)
      digitInputRefs.current[index - 1]?.focus();
  };

  const pair = async (e) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length !== 6) { pushToast(t('wireless.lutfen_6_haneli_kodu_tam_girin')); return; }
    setBusy(true);
    try {
      await api.post('/api/pairing/pair-code', { ip, port: Number(pairPort), pairing_code: code });
      setPaired(true);
      pushToast(t('wireless.eslestirme_basarili_simdi_baglanti'));
    } catch (err) {
      pushToast(err.detail || t('wireless.eslestirme_basarisiz_kodu_veya_ip'));
    } finally {
      setBusy(false);
    }
  };

  const connect = async (e) => {
    e.preventDefault();
    setConnectBusy(true);
    try {
      await api.post('/api/pairing/manual', { ip, port: Number(connectPort) });
      pushToast(t('wireless.baglanti_kuruluyor'));
    } catch (err) {
      pushToast(err.detail || t('wireless.baglanti_basarisiz_baglanti_portunu'));
    } finally {
      setConnectBusy(false);
    }
  };

  if (paired) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className="flex flex-col gap-3 w-full"
      >
        <div className="flex items-center gap-2 text-[12px] font-semibold text-foreground">
          <CheckCircle2 className="size-4 text-status-active shrink-0" />
          <span>{t('wireless.cihaz_basariyla_eslestirildi')}</span>
        </div>
        <div className={NOTE}>
          <span className={NOTE_TITLE}>
            <AlertCircle className="size-3.5 inline" /> {' '}{t('wireless.xiaomi_hyperos_samsung_ipucu')}
          </span>
          {t('common.telefonda')}{' '} <b className="text-foreground">{t('wireless.kablosuz_hata_ayiklama')}</b> {' '}{t('wireless.anahtarini_bir_kez_kapatip_tekrar')}
        </div>
        <div className={NOTE}>
          <span className={NOTE_TITLE}>
            <AlertTriangle className="size-3.5 inline text-warning shrink-0" /> {' '}{t('wireless.port_numarasi_bos_gorunmuyor_mu')}
          </span>
          {t('wireless.telefonunuz_hotspot_erisim_noktasi')}{' '} <b className="text-foreground">{t('wireless.5555_usb')}</b> {' '}{t('wireless.sekmesini_kullanin_veya_laptop_tan')}
        </div>
        <p className="text-[10.5px] text-muted-foreground">
          {t('wireless.ana_ekrandaki')}{' '} <b className="text-foreground">{t('wireless.ip_adresi_ve_baglanti_noktasi')}</b> {' '}{t('wireless.satirindan_baglanti_portunu_girin')}
        </p>
        <form onSubmit={connect} className="flex items-center gap-2 w-full">
          <span className="flex h-9 shrink-0 items-center rounded-full bg-muted/60 px-4 font-mono text-[11.5px] text-muted-foreground">
            {ip} :
          </span>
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
          <button
            type="submit"
            disabled={connectBusy}
            className={cn(INK, 'px-4')}
          >
            {connectBusy ? <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" /> : <ArrowRight className="size-3.5" />}
            <span>{connectBusy ? t('common.baglaniyor') : t('common.baglan')}</span>
          </button>
        </form>
      </motion.div>
    );
  }

  return (
    <form onSubmit={pair} className="flex flex-col gap-3 w-full">
      {/* Hotspot limitation warning */}
      <div className={NOTE}>
        <span className={NOTE_TITLE}>
          <AlertTriangle className="size-3.5 inline text-warning shrink-0" />
          {t('wireless.telefon_hotspot_olamaz')}
        </span>
        {t('wireless.telefon_dagitici_hotspot_laptop_alici')}{' '} <b className="text-foreground">{t('wireless.ayni_wi_fi_agina')}</b> {' '}{t('wireless.bagli_olmali_veya')}{' '} <b className="text-foreground">{t('wireless.laptop_un_mobil_etkin_noktasi')}</b> {' '}{t('wireless.acilmalidir_ya_da')}{' '} <b className="text-foreground">{t('wireless.5555_usb')}</b> {' '}{t('wireless.sekmesini_kullanin')}
      </div>

      <p className="text-[10.5px] text-muted-foreground">
        {t('common.telefonda')}{' '} <b className="text-foreground">{t('wireless.cihazi_esleme_koduyla_esle')}</b> {' '}{t('wireless.penceresindeki_ip_port_ve_6_haneli')}
      </p>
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
          className={cn(FIELD, 'w-28')}
        />
      </div>

      {/* 6-digit boxes */}
      <div className="flex items-center justify-center gap-2">
        {digits.map((val, idx) => (
          <input
            key={idx}
            ref={(el) => (digitInputRefs.current[idx] = el)}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label={t('wireless.kod_hanesi', { n: idx + 1 })}
            maxLength={6}
            value={val}
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className={cn('size-11 rounded-2xl text-center font-mono text-[15px] font-bold text-foreground outline-none transition-[background-color,box-shadow] duration-150 focus:ring-2 focus:ring-ring', val ? 'bg-card shadow-xs ring-1 ring-border/70' : 'bg-muted')}
          />
        ))}
      </div>

      <button
        type="submit"
        disabled={busy}
        className={cn(INK, 'w-full')}
      >
        {busy ? (
          <span className="size-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
        ) : (
          <>
            <span>{t('wireless.cihazi_eslestir')}</span>
            <ArrowRight className="size-3.5" />
          </>
        )}
      </button>

      {/* Nereden Alırım Rehberi */}
      <div className={cn(NOTE, 'bg-transparent shadow-none')}>
        <span className={NOTE_TITLE}>
          <Smartphone className="size-3.5 inline text-primary" /> {' '}{t('wireless.kodu_nereden_alirim')}
        </span>
        {t('common.telefonda')}{' '} <b className="text-foreground">{t('wireless.ayarlar_gelistirici_secenekleri')}</b> {' '}{t('wireless.menusune_girip')}{' '} <b className="text-foreground">{t('wireless.cihazi_esleme_koduyla_esle')}</b> {' '}{t('wireless.secenegine_dokunun')}
      </div>
    </form>
  );
}

// ── Yeni cihaz eşleştirme yöntemleri (QR · 6 haneli kod · 5555/USB) ─────────────
// "Cihaz bağla" penceresinin (devices/ConnectDialog.jsx) sağ sütunu. Kendi kabuğu yoktur: pencere başlığı ve kapanış dışarıda.
export default function PairingMethods({ className }) {
  const [activeTab, setActiveTab] = useState('qr');
  // The Wi-Fi safety dialog sends people here ("connect with a pairing code"): show that method.
  const requestedTab = useDeviceHubStore((s) => s.pairingTab);
  useEffect(() => { if (requestedTab?.id) setActiveTab(requestedTab.id); }, [requestedTab]);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showArchGuide, setShowArchGuide] = useState(false);
  const [showCodeHint, setShowCodeHint] = useState(false);

  // Backend QrPayload: { service_name, password, text }
  // text = "WIFI:T:ADB;S:<service>;P:<password>;;" — QR olarak taratılacak string
  const fetchQr = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.post('/api/pairing/qr');
      if (!res.service_name || !res.password || !res.text) {
        throw new Error(t('wireless.gecerli_eslestirme_verisi_alinamadi'));
      }
      const dataUrl = await QRCode.toDataURL(res.text, {
        width: 200,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      console.warn('[OpenDeX Wireless 📡] QR kodu oluşturulamadı:', err);
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchQr(); }, [fetchQr]);

  // Proactive fallback nudge (Cihaz Geçiş Planı §5.1): the backend's own
  // mDNS listener only warns in its log after 120s of silence — by the time
  // a user is staring at a QR code that never scans, that's a long wait.
  // Suggest the mDNS-independent 6-digit code well before that, without
  // waiting for the backend to give up.
  useEffect(() => {
    if (activeTab !== 'qr' || loading || error || !qrDataUrl) {
      setShowCodeHint(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowCodeHint(true), 45000);
    return () => window.clearTimeout(timer);
  }, [activeTab, loading, error, qrDataUrl]);

  const TABS = [
    { id: 'qr',   label: t('wireless.qr_kod'),       desc: t('wireless.kamerayla_tara'),       icon: QrCode },
    { id: 'code', label: t('wireless.6_haneli_kod_2'),  desc: t('wireless.pin_kod_ile'),        icon: Hash },
    { id: 'ip',   label: t('wireless.5555_usb_2'),    desc: t('wireless.tek_tikla_kablosuz'),   icon: Zap, tip: t('wifisafety.tooltip_5555') },
  ];

  // The content slides the way the chosen tile moved (as the tray panel's pages do).
  const order = TABS.map((tab) => tab.id);
  const [shown, setShown] = useState({ id: activeTab, dir: 0 });
  if (shown.id !== activeTab) setShown({ id: activeTab, dir: Math.sign(order.indexOf(activeTab) - order.indexOf(shown.id)) });

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {/* Method: three tiles, the chosen one carries the ink; it slides to the next one pressed. */}
      <LayoutGroup id="pairing-methods">
        <div role="group" aria-label={t('devices.add_new_device')} className="grid shrink-0 grid-cols-3 gap-1.5">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={active}
                data-tooltip={tab.tip}
                className={cn(
                  'group relative flex min-w-0 cursor-pointer flex-col items-start gap-0.5 rounded-2xl px-3 py-2.5 text-left outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                  active ? 'z-10 text-primary-foreground' : 'z-0 bg-muted hover:bg-accent',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="pairing-method-ink"
                    aria-hidden="true"
                    className="absolute inset-0 rounded-2xl bg-primary"
                    transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                  />
                )}
                <span className="relative flex items-center gap-1.5">
                  <Kick on={active}><Icon className={cn('size-3.5 shrink-0', !active && 'text-muted-foreground')} strokeWidth={2} /></Kick>
                  <span className="truncate text-[11.5px] font-semibold leading-[15px]">{tab.label}</span>
                </span>
                <span className={cn('relative truncate pl-5 text-[10px] leading-tight', active ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
                  {tab.desc}
                </span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>

      {/* The chosen method: its height glides, its content slides in from the side it was chosen on. */}
      <motion.div layout transition={{ layout: { duration: 0.32, ease: [0.32, 0.72, 0, 1] } }} className="relative overflow-hidden">
        <AnimatePresence mode="popLayout" initial={false} custom={shown.dir}>
          <motion.div
            key={activeTab}
            custom={shown.dir}
            variants={SLIDE}
            initial="enter"
            animate="center"
            exit="leave"
            transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
            className="flex w-full flex-col gap-2.5"
          >
            {/* ── QR Kod ── */}
            {activeTab === 'qr' && (
              <>
                <div className={STRIP}>
                  <Wifi className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2} />
                  <span className="text-[10.5px] text-muted-foreground">
                    {t('wireless.wi_fi_agi_icin_ideal_windows_aginizin')}{' '} <b className="text-foreground">{t('wireless.ozel_ag')}</b> {' '}{t('wireless.oldugundan_emin_olun')}
                  </span>
                </div>

                <div className={NOTE}>
                  <span className={NOTE_TITLE}>
                    <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                    {t('wireless.onemli_ag_kurali_telefon_hotspot')}
                  </span>
                  {t('wireless.telefon_dagitici_hotspot_laptop_alici_2')}{' '} <b className="text-foreground">{t('wireless.ayni_wi_fi_agina')}</b> {' '}{t('wireless.bagli_olmali_veya')}{' '} <b className="text-foreground">{t('wireless.laptop_un_mobil_etkin_noktasi')}</b> {' '}{t('wireless.acilmalidir_ya_da')}{' '} <b className="text-foreground">{t('wireless.5555_usb')}</b> {' '}{t('wireless.sekmesini_kullanin')}
                </div>

                <p className="px-1 text-[10.5px] leading-relaxed text-muted-foreground">
                  {t('common.telefonda')}{' '} <b className="text-foreground">{t('wireless.ayarlar_gelistirici_secenekleri_2')}</b> {' '}{t('wireless.yolunu_izleyip_bu_kodu_tarayin')}
                </p>

                <div className="flex flex-col items-center gap-2 py-0.5">
                  {loading ? (
                    <QrCodeSkeleton />
                  ) : error ? (
                    <div className={cn(CARD, 'flex w-full flex-col items-center gap-2.5 p-4')}>
                      <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                        <AlertTriangle className="size-5" strokeWidth={1.8} />
                      </span>
                      <p className="text-[11.5px] font-semibold text-foreground">{t('wireless.qr_kod_uretilemedi')}</p>
                      <p className="text-center text-[10.5px] text-muted-foreground">{error}</p>
                      <button type="button" onClick={fetchQr} className={cn(INK, 'px-4')}>
                        <RotateCw className="size-3.5" />
                        <span>{t('wireless.tekrar_dene')}</span>
                      </button>
                    </div>
                  ) : qrDataUrl ? (
                    <div className="flex flex-col items-center gap-2">
                      <motion.div
                        key={qrDataUrl}
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                        className="rounded-[20px] bg-white p-2.5 shadow-xs ring-1 ring-border/70"
                      >
                        <img src={qrDataUrl} alt={t('wireless.opendex_wireless_pairing_qr')} className="block size-[160px] rounded-lg" />
                      </motion.div>
                      <RefreshButton onClick={fetchQr} />
                    </div>
                  ) : null}
                </div>

                <AnimatePresence>
                  {showCodeHint && (
                    <motion.button
                      type="button"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      onClick={() => setActiveTab('code')}
                      className="flex w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-2xl bg-warning/10 px-3 py-2.5 text-left outline-none ring-1 ring-warning/30 transition-colors hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                      <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-foreground">
                        {t('wireless.telefon_taramiyor_gibi_mi_gorunuyor')}{' '} <b className="font-semibold">{t('wireless.6_haneli_kod')}</b> {' '}{t('wireless.mdns_gerektirmez')}
                      </span>
                      <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </motion.button>
                  )}
                </AnimatePresence>
              </>
            )}

            {/* ── 6 Haneli Kod ── */}
            {activeTab === 'code' && (
              <>
                <div className={STRIP}>
                  <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2} />
                  <span className="text-[10.5px] text-muted-foreground">{t('wireless.mdns_ve_guvenlik_duvari_engellerini')}</span>
                </div>
                <PairingCodeEntry />
              </>
            )}

            {/* ── 5555 / USB ── */}
            {activeTab === 'ip' && (
              <>
                <div className={STRIP}>
                  <Zap className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2} />
                  <span className="text-[10.5px] text-muted-foreground">{t('wireless.kabloyu_1_kez_tak_sonsuza_dek')}</span>
                </div>
                <ManualIpEntry />
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* ── Why a private network: a section that opens in place ── */}
      <motion.section layout="position" className={cn(CARD, 'overflow-hidden')}>
        <button
          type="button"
          aria-expanded={showArchGuide}
          onClick={() => setShowArchGuide((p) => !p)}
          className="group flex h-11 w-full cursor-pointer items-center gap-2 px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ShieldCheck className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-foreground">{t('wireless.neden_ozel_ag_private_gereklidir')}</span>
          <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200', showArchGuide && 'rotate-180')} />
        </button>
        <AnimatePresence initial={false}>
          {showArchGuide && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
              className="overflow-hidden"
            >
              <ol className="flex flex-col gap-2 px-3 pb-3">
                {[
                  { num: '1', title: t('wireless.windows_guvenlik_duvari_ozel_ag_kurali'), body: t('wireless.ag_profili_ortak_public_ise_windows') },
                  { num: '2', title: t('wireless.android_hotspot_izolasyonu'), body: t('wireless.tasinabilir_hotspot_aglarinda_android') },
                  { num: '3', title: t('wireless.opendex_cozumu'), body: t('wireless.6_haneli_kod_ve_5555_modu_mdns_i'), accent: true },
                ].map((item) => (
                  <li key={item.num} className="flex items-start gap-2.5">
                    <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold tabular-nums', item.accent ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
                      {item.num}
                    </span>
                    <div className="min-w-0">
                      <p className="mb-0.5 text-[11px] font-semibold leading-tight text-foreground">{item.title}</p>
                      <p className="text-[10.5px] leading-relaxed text-muted-foreground">{item.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </div>
  );
}

// A method's content: in from the side it was chosen on, out to the other.
const SLIDE = {
  enter: (dir) => ({ x: dir === 0 ? 0 : `${dir * 40}%`, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  leave: (dir) => ({ x: dir === 0 ? 0 : `${dir * -40}%`, opacity: 0 }),
};

/** "Refresh the code": the arrows give a full turn each press. */
function RefreshButton({ onClick }) {
  const [turns, setTurns] = useState(0);
  return (
    <button
      type="button"
      onClick={() => { setTurns((n) => n + 1); onClick(); }}
      className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <motion.span className="grid" animate={{ rotate: turns * 360 }} transition={{ type: 'spring', stiffness: 220, damping: 20 }}>
        <RefreshCw className="size-3.5" strokeWidth={2} />
      </motion.span>
      <span>{t('wireless.kodu_yenile')}</span>
    </button>
  );
}
