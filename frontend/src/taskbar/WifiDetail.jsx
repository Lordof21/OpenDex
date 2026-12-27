// The Wi-Fi page (control centre and tray panel): the network in use as the page's one ink tile with what can be done to it, then ONE list:
// what is near (known networks first), and the known ones that are not. Join with a password or, for a saved network, without one
// (daemon). The phone is re-read after every action: nothing is shown as done before it is.

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Eye, EyeOff, LoaderCircle, Lock, RefreshCw, Trash2, Wifi } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { Slide } from '../ui/travel.jsx';
import { PRESS, TILE } from '../ui/Bento.jsx';
import RadioOff from './RadioOff.jsx';
import { useConnectivityStore } from '../state/connectivityStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { isWirelessLink, sessionRunsOverWifi } from '../wireless/connectionStatus.js';
import { SignalBars } from './connectivityParts.jsx';
import Button from '../ui/Button.jsx';
import { ConfirmStrip, EmptyNote } from '../ui/Feedback.jsx';
import { t } from '../i18n/index.js';

// Four adb commands per read, and no phone event exists for it (see backend ChangeWatch): rarely, the page re-reads itself after every action anyway.
const STATUS_POLL_MS = 15000;

const STANDARD = {
  legacy: '802.11a/b/g',
  '11n': 'Wi-Fi 4 (802.11n)',
  '11ac': 'Wi-Fi 5 (802.11ac)',
  '11ax': 'Wi-Fi 6 (802.11ax)',
  '11ad': 'WiGig (802.11ad)',
  '11be': 'Wi-Fi 7 (802.11be)',
};

const SECURITY = {
  open: t('taskbar.acik_sifresiz'),
  owe: t('taskbar.gelismis_acik_owe'),
  wep: t('taskbar.wep_guvensiz'),
  wpa2: t('taskbar.wpa2_kisisel'),
  wpa3: t('taskbar.wpa3_kisisel'),
  eap: t('taskbar.wpa2_3_kurumsal'),
  'eap-wpa3': t('taskbar.wpa3_kurumsal'),
  'eap-192': t('taskbar.wpa3_kurumsal_192_bit'),
  'wapi-psk': 'WAPI-PSK',
  'wapi-cert': t('taskbar.wapi_sertifika'),
  passpoint: 'Passpoint',
  'passpoint-r3': 'Passpoint R3',
  osen: 'OSEN',
  dpp: 'Easy Connect (DPP)',
};

const QUALITY = [t('taskbar.cok_zayif'), t('taskbar.zayif'), t('common.orta'), t('common.iyi'), t('taskbar.mukemmel')];

export function channelOf(freq) {
  if (!freq) return null;
  if (freq === 2484) return 14;
  if (freq >= 2412 && freq < 2484) return (freq - 2407) / 5;
  if (freq >= 5955 && freq <= 7115) return (freq - 5950) / 5;
  if (freq >= 5000 && freq < 5925) return (freq - 5000) / 5;
  return null;
}

export function standardLabel(standard, band) {
  if (standard === '11ax' && band === '6 GHz') return 'Wi-Fi 6E (802.11ax)';
  return STANDARD[standard] || standard || null;
}

const securityLabel = (s) => SECURITY[s] || (s ? s.toUpperCase() : null);

/** The network in use. Its figures are on it; the rest of what is known about it opens under them. */
function ConnectedTile({ wifi, onForget, onDisconnect }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // This very session runs over the phone's Wi-Fi: leaving it would cut OpenDeX off (the backend refuses too).
  const carriesSession = useSystemStore((s) => sessionRunsOverWifi(s.devices, wifi.ip));
  const channel = channelOf(wifi.frequency);
  const figures = [
    [wifi.rssi != null ? QUALITY[wifi.bars ?? 0] : '—', wifi.rssi != null ? `${wifi.rssi} dBm` : t('taskbar.sinyal')],
    [wifi.tx_mbps || wifi.rx_mbps ? `${wifi.tx_mbps ?? '—'} / ${wifi.rx_mbps ?? '—'}` : '—', 'Mbps ↑ / ↓'],
    [wifi.band || '—', channel ? `kanal ${channel}` : t('taskbar.bant')],
  ];
  const details = [
    [t('taskbar.standart'), standardLabel(wifi.standard, wifi.band)],
    [t('taskbar.guvenlik'), securityLabel(wifi.security)],
    [t('taskbar.ip_adresi'), wifi.ip && (wifi.prefix != null ? `${wifi.ip}/${wifi.prefix}` : wifi.ip)],
    [t('taskbar.ag_gecidi'), wifi.gateway],
    ['MAC', wifi.mac && `${wifi.mac}${wifi.mac_randomized ? ' (rastgele)' : wifi.mac_randomized === false ? ' (cihaz)' : ''}`],
    ['BSSID', wifi.bssid],
  ].filter(([, value]) => value);
  const disconnect = async () => {
    setBusy(true);
    try {
      await onDisconnect();
    } finally {
      setBusy(false);
    }
  };
  const pill = cn(PRESS, 'h-8 rounded-full bg-primary-foreground/15 px-3.5 text-[12px] font-semibold hover:bg-primary-foreground/25 disabled:cursor-default disabled:opacity-40');
  return (
    <motion.section layout="position" aria-label={wifi.ssid} className="relative shrink-0 rounded-[18px] bg-primary p-3.5 text-primary-foreground">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-foreground text-primary"><Wifi className="size-5" strokeWidth={2} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold leading-5 tracking-[-0.01em]" title={wifi.ssid}>{wifi.ssid}</span>
          <span className="block text-[11.5px] leading-4 text-primary-foreground/70">{t('common.bagli')}</span>
        </span>
        <SignalBars n={wifi.bars} />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {figures.map(([value, label]) => (
          <p key={label} className="min-w-0">
            <span className="block truncate text-[15px] font-semibold leading-[18px] tracking-[-0.02em] tabular-nums">{value}</span>
            <span className="block truncate text-[11px] leading-[14px] text-primary-foreground/60">{label}</span>
          </p>
        ))}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.dl key="details" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-primary-foreground/15 pt-2.5 text-[11.5px] leading-4">
              {details.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-primary-foreground/60">{label}</dt>
                  <dd className="select-text truncate text-right font-medium tabular-nums" title={value}>{value}</dd>
                </div>
              ))}
            </div>
          </motion.dl>
        )}
      </AnimatePresence>
      {confirm ? (
        <div className="mt-2 rounded-xl bg-popover text-popover-foreground">
          <ConfirmStrip message={t('taskbar.bu_ag_unutulsun_mu_yeniden_baglanmak')} onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onForget(wifi.network_id); }} />
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-1.5">
          <button type="button" className={pill} disabled={busy || carriesSession} onClick={disconnect}>{busy ? t('taskbar.kesiliyor') : t('taskbar.baglantiyi_kes')}</button>
          {wifi.network_id != null && <button type="button" className={pill} disabled={carriesSession} onClick={() => setConfirm(true)}>{t('taskbar.bu_agi_unut')}</button>}
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={cn(pill, 'ml-auto flex items-center gap-1 bg-transparent pr-2')}>
            {t('flyout.ayrinti')}<ChevronDown className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')} />
          </button>
        </div>
      )}
      {carriesSession && <p className="mt-2 text-[11px] leading-[15px] text-primary-foreground/70" data-testid="wifi-carries-session">{t('taskbar.opendex_bu_wi_fi_uzerinden_bagli')}</p>}
    </motion.section>
  );
}

function PasswordForm({ network, onCancel, onSubmit }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const valid = password.length >= 8 && password.length <= 63;

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const r = await onSubmit(password);
    setBusy(false);
    if (!r.ok) setError(r.error || t('taskbar.baglanilamadi'));
  };

  return (
    <form onSubmit={submit} className={cn(TILE, 'shrink-0 p-3')} aria-label={t('taskbar.ssid_sifresi', { ssid: network.ssid })}>
      <label className="block text-[11px] text-muted-foreground" htmlFor="wifi-password">
        {t('taskbar.ssid_icin_sifre_securitylabel', { ssid: network.ssid, securityLabel: securityLabel(network.security) })}
      </label>
      <div className="mt-1 flex items-center gap-1 rounded-xl border border-border bg-background px-2">
        <input
          id="wifi-password"
          type={show ? 'text' : 'password'}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={63}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="h-7 min-w-0 flex-1 bg-transparent text-[11px] outline-none"
        />
        <button
          type="button"
          className="grid size-6 place-items-center text-muted-foreground hover:text-foreground cursor-pointer"
          aria-label={show ? t('taskbar.sifreyi_gizle') : t('taskbar.sifreyi_goster')}
          onClick={() => setShow((v) => !v)}
        >
          {show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-[11px] text-destructive">{error}</p>}
      {!error && password.length > 0 && !valid && (
        <p className="mt-1 text-[11px] text-muted-foreground">{t('taskbar.sifre_8_63_karakter_olmali')}</p>
      )}
      <div className="mt-1.5 flex justify-end gap-1">
        <Button size="2xs" variant="ghost" onClick={onCancel}>{t('common.iptal')}</Button>
        <Button size="2xs" type="submit" disabled={!valid || busy}>
          {busy ? t('common.baglaniyor') : t('common.baglan')}
        </Button>
      </div>
    </form>
  );
}

/** One network. The row joins; a known one can be forgotten from its end. */
function NetworkRow({ network, saved, near = true, joining, onJoin, onForget }) {
  const [confirm, setConfirm] = useState(false);
  const known = Boolean(saved);
  const closed = near && !network.connectable && !known;
  return (
    <div className="group/net relative">
      <button
        type="button"
        disabled={!near}
        onClick={() => onJoin(near ? network : saved)}
        title={closed ? t('taskbar.kurumsal_wep_aglara_telefonun_kendi') : undefined}
        aria-label={t('taskbar.ssid_agina_baglan', { ssid: network.ssid })}
        className={cn('flex h-[50px] w-full items-center gap-3 rounded-[14px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring', near ? 'cursor-pointer hover:bg-accent/60' : 'cursor-default', (closed || !near) && 'opacity-60', known && 'pr-11')}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
          {joining ? <LoaderCircle className="size-4 animate-spin" aria-label={t('taskbar.baglaniyor')} /> : near ? <SignalBars n={network.bars} /> : <Wifi className="size-4 text-muted-foreground" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-[17px]">{network.ssid}</span>
          <span className="block truncate text-[11px] leading-[14px] text-muted-foreground">
            {(near ? [known && t('taskbar.kayitli'), network.band, securityLabel(network.security)] : [t('taskbar.menzil_disinda'), securityLabel(network.kind || network.security)]).filter(Boolean).join(' · ')}
          </span>
        </span>
        {near && network.secured && !known && <Lock className="mr-1.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>
      {known && (
        <button type="button" onClick={() => setConfirm(true)} aria-label={t('taskbar.ssid_agini_unut', { ssid: network.ssid })} data-tooltip={t('taskbar.unut')} className="absolute right-1.5 top-[9px] grid size-8 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring">
          <Trash2 className="size-4" strokeWidth={1.8} />
        </button>
      )}
      {confirm && (
        <ConfirmStrip message={t('taskbar.bu_ag_unutulsun_mu_yeniden_baglanmak')} onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onForget(saved.network_id); }} />
      )}
    </div>
  );
}

export default function WifiDetail({ enabled, onSwitch }) {
  const wifi = useConnectivityStore((s) => s.wifi);
  const saved = useConnectivityStore((s) => s.saved);
  const scan = useConnectivityStore((s) => s.scan);
  const scanning = useConnectivityStore((s) => s.scanning);
  const wifiError = useConnectivityStore((s) => s.wifiError);
  const joining = useConnectivityStore((s) => s.joining);
  const [ask, setAsk] = useState(null); // network awaiting its password

  useEffect(() => {
    const store = useConnectivityStore.getState();
    store.loadWifi();
    const id = setInterval(() => useConnectivityStore.getState().loadWifi(), STATUS_POLL_MS);
    return () => clearInterval(id);
  }, []);

  // Over Wi-Fi the phone's radio carries the video stream, and a scan makes it leave the connected channel (hundreds of
  // ms per band, DFS channels longer): the picture freezes. So there, opening the page shows the last scan only; the
  // refresh button scans on request.
  const wirelessLink = useSystemStore((s) => isWirelessLink(s.devices));

  // Nearby networks: the last scan at once, then a fresh one (not over Wi-Fi) — and again whenever Wi-Fi is switched on.
  useEffect(() => {
    if (!enabled) return;
    const store = useConnectivityStore.getState();
    store.loadNetworks().then(() => {
      if (!isWirelessLink(useSystemStore.getState().devices)) useConnectivityStore.getState().scanWifi();
    });
  }, [enabled]);

  const connectedSsid = wifi?.connected ? wifi.ssid : null;
  const savedBySsid = useMemo(() => new Map(saved.map((n) => [n.ssid, n])), [saved]);
  const inRange = useMemo(() => new Set(scan.map((n) => n.ssid)), [scan]);
  const nearby = scan.filter((n) => n.ssid !== connectedSsid)
    .sort((x, y) => Number(savedBySsid.has(y.ssid)) - Number(savedBySsid.has(x.ssid)));
  // Known networks that are near stand first in the one list; those that are not are listed under it.
  const far = saved.filter((n) => n.ssid !== connectedSsid && !inRange.has(n.ssid));
  const toast = (m) => useSystemStore.getState().pushToast?.(m);

  const join = async (network) => {
    const store = useConnectivityStore.getState();
    const known = savedBySsid.get(network.ssid);
    if (known) {
      const r = await store.connectSaved(known);
      if (r.needPassword) setAsk({ ssid: known.ssid, security: known.kind });
      else if (!r.ok && r.error) toast(r.error);
      return;
    }
    if (!network.connectable) {
      toast(t('taskbar.kurumsal_wep_aglara_telefonun_kendi_2'));
      return;
    }
    if (network.secured) {
      setAsk({ ssid: network.ssid, security: network.security });
      return;
    }
    const r = await store.connectWifi(network.ssid, network.security, null);
    if (!r.ok) toast(r.error);
  };

  const submitPassword = async (password) => {
    const r = await useConnectivityStore.getState().connectWifi(ask.ssid, ask.security, password);
    if (r.ok) setAsk(null);
    return r;
  };

  const forget = (networkId) => useConnectivityStore.getState().forgetWifi(networkId);

  if (enabled === false) {
    return <RadioOff title={t('taskbar.wi_fi')} label={t('taskbar.wi_fi_ac_kapat')} onSwitch={onSwitch} names={saved.map((n) => n.ssid)} />;
  }

  return (
    <div className="flex h-full flex-col gap-2 pt-1">
      {wifi?.connected && <ConnectedTile wifi={wifi} onForget={forget} onDisconnect={() => useConnectivityStore.getState().disconnectWifi()} />}
      {wifiError && !wifi && <EmptyNote>{t('taskbar.wi_fi_durumu_okunamadi_wifierror', { wifiError })}</EmptyNote>}
      {joining && joining !== connectedSsid && (
        <div className="flex h-11 shrink-0 items-center gap-2.5 rounded-[18px] bg-muted px-3.5 text-[12px] font-medium" role="status">
          <LoaderCircle className="size-4 animate-spin" />{t('taskbar.joining_agina_baglaniliyor', { joining })}
        </div>
      )}
      {ask && <PasswordForm key={ask.ssid} network={ask} onCancel={() => setAsk(null)} onSubmit={submitPassword} />}
      <section aria-label={t('taskbar.cevredeki_aglar')} className={cn(TILE, 'flex min-h-0 flex-1 flex-col p-1.5')}>
        <header className="flex h-8 shrink-0 items-center gap-2 pl-2">
          <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{t('taskbar.cevredeki_aglar')}</h3>
          {wifi && !wifi.connected && !joining && <span className="shrink-0 text-[11px] text-muted-foreground">{t('taskbar.bir_aga_bagli_degil')}</span>}
          <button
            type="button"
            onClick={() => useConnectivityStore.getState().scanWifi()}
            disabled={scanning}
            aria-label={t('taskbar.aglari_yeniden_tara')}
            data-tooltip={wirelessLink ? t('taskbar.telefon_wi_fi_ile_bagliyken_tarama') : t('taskbar.aglari_yeniden_tara')}
            className="grid size-8 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          >
            <RefreshCw className={cn('size-4', scanning && 'animate-spin')} />
          </button>
        </header>
        <div className="dex-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          {nearby.map((n) => (
            <Slide key={n.bssid}><NetworkRow network={n} saved={savedBySsid.get(n.ssid)} joining={joining === n.ssid} onJoin={join} onForget={forget} /></Slide>
          ))}
          {!nearby.length && <EmptyNote className="px-2">{scanning ? t('taskbar.taraniyor') : t('taskbar.cevrede_ag_bulunamadi')}</EmptyNote>}
          {far.length > 0 && (
            <>
              <h4 className="px-2 pb-1 pt-2.5 text-[11.5px] font-semibold text-muted-foreground">{t('taskbar.kayitli_aglar')}</h4>
              {far.map((n) => <Slide key={n.network_id}><NetworkRow network={n} saved={n} near={false} onJoin={join} onForget={forget} /></Slide>)}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
