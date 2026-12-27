// The Bluetooth page (control centre and tray panel): each connected device as an ink tile with its battery, the paired ones as one list.
// Connecting and disconnecting is one press on the row; what is rarer (its address, forgetting it) opens under it. An action the phone
// refused (permission_denied, or connect/disconnect below Android 13) is hidden for the rest of the session. When the daemon cannot
// answer, the backend's read-only `dumpsys` list is shown without actions.

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bluetooth as BluetoothIcon, Car, ChevronDown, Headphones, Keyboard, Laptop, LoaderCircle, Smartphone, Speaker, Watch } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { Slide } from '../ui/travel.jsx';
import { PRESS, TILE } from '../ui/Bento.jsx';
import RadioOff from './RadioOff.jsx';
import { btErrorText, useConnectivityStore } from '../state/connectivityStore.js';
import { ConfirmStrip, EmptyNote } from '../ui/Feedback.jsx';
import { t } from '../i18n/index.js';

const POLL_MS = 6000;
const READONLY_POLL_MS = 10000; // the fallback is a full `dumpsys bluetooth_manager` — keep it rare

const KIND = {
  headphones: { icon: Headphones, label: t('taskbar.kulaklik') },
  speaker: { icon: Speaker, label: t('taskbar.hoparlor') },
  watch: { icon: Watch, label: t('taskbar.saat_giyilebilir') },
  car: { icon: Car, label: t('taskbar.arac') },
  phone: { icon: Smartphone, label: t('common.telefon') },
  computer: { icon: Laptop, label: t('common.bilgisayar') },
  input: { icon: Keyboard, label: t('taskbar.giris_aygiti') },
  other: { icon: BluetoothIcon, label: t('common.diger') },
};

const kindOf = (d) => KIND[d.kind] || KIND.other;

// Services the device advertises (daemon: SDP/GATT UUIDs) — not which one is connected this instant.
const PROFILE = { media: t('taskbar.medya_sesi_2'), call: t('taskbar.arama'), input: t('taskbar.giris') };
export const profilesLabel = (profiles) =>
  (profiles || []).map((p) => PROFILE[p]).filter(Boolean).join(' · ') || null;

const idOf = (d) => d.address || d.display_address || d.name;

function Device({ device, busy, hidden, readonly, onAction }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { icon: Icon, label } = kindOf(device);
  const name = device.name || device.display_address || device.address || t('taskbar.adsiz_cihaz');
  const ink = device.connected === true;
  const canAct = !readonly && Boolean(device.address);
  const verb = ink ? 'disconnect' : 'connect';
  const quiet = ink ? 'text-primary-foreground/70' : 'text-muted-foreground';
  const pill = cn(PRESS, 'h-8 shrink-0 rounded-full px-3.5 text-[12px] font-semibold', ink ? 'bg-primary-foreground/15 hover:bg-primary-foreground/25' : 'bg-muted hover:bg-accent');
  const facts = [[t('taskbar.profiller'), profilesLabel(device.profiles)], [t('taskbar.adres'), device.address || device.display_address]].filter(([, value]) => value);
  return (
    <motion.div layout="position" className={ink ? 'rounded-[18px] bg-primary p-2 text-primary-foreground' : cn('rounded-[14px] transition-colors', open && 'bg-muted/60')}>
      <div className="flex items-center gap-2 px-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} aria-label={t('taskbar.name_ayrintilari', { name })} className="flex h-[52px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[14px] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className={cn('grid size-10 shrink-0 place-items-center rounded-full', ink ? 'bg-primary-foreground text-primary' : 'bg-muted')}>
            {busy ? <LoaderCircle className="size-5 animate-spin" aria-label={t('taskbar.islem_suruyor')} /> : <Icon className="size-5" strokeWidth={1.8} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-semibold leading-[18px]" title={name}>{name}</span>
            <span className={cn('block truncate text-[11px] leading-[14px]', quiet)}>
              {label}
              {device.battery >= 0 && <span aria-label={t('taskbar.pil_yuzde_battery', { battery: device.battery })}>{` · %${device.battery}`}</span>}
            </span>
          </span>
          <ChevronDown className={cn('size-4 shrink-0 transition-transform duration-200', quiet, open && 'rotate-180')} />
        </button>
        {canAct && !hidden[verb] && <button type="button" disabled={busy} className={pill} onClick={() => onAction(device.address, verb)}>{ink ? t('taskbar.baglantiyi_kes') : t('common.baglan')}</button>}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="more" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <div className="flex items-end gap-3 px-2 pb-2 pt-1">
              <dl className={cn('min-w-0 flex-1 text-[11.5px] leading-[17px]', quiet)}>
                {facts.map(([what, value]) => <div key={what} className="truncate" title={value}><dt className="inline">{what}: </dt><dd className="inline select-text">{value}</dd></div>)}
              </dl>
              {canAct && !hidden.forget && !confirm && <button type="button" className={pill} onClick={() => setConfirm(true)} aria-label={t('taskbar.name_cihazini_unut', { name })}>{t('taskbar.unut')}</button>}
            </div>
            {confirm && (
              <div className="rounded-xl bg-popover text-popover-foreground">
                <ConfirmStrip message={t('taskbar.bu_cihaz_unutulsun_mu_yeniden')} onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onAction(device.address, 'forget'); }} />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default function BluetoothDetail({ enabled, onSwitch }) {
  const bt = useConnectivityStore((s) => s.bt);
  const btBusy = useConnectivityStore((s) => s.btBusy);
  const btHidden = useConnectivityStore((s) => s.btHidden);
  const btError = useConnectivityStore((s) => s.btError);
  const readonly = Boolean(bt?.readonly);


  useEffect(() => {
    useConnectivityStore.getState().loadBt();
    const id = setInterval(() => useConnectivityStore.getState().loadBt(), readonly ? READONLY_POLL_MS : POLL_MS);
    return () => clearInterval(id);
  }, [readonly, enabled]);

  const onAction = (address, verb) => useConnectivityStore.getState().btAction(address, verb);

  if (enabled === false) {
    return <RadioOff title={t('taskbar.bluetooth')} label={t('taskbar.bluetooth_ac_kapat')} onSwitch={onSwitch} names={(bt?.devices || []).map((d) => d.name).filter(Boolean)} />;
  }
  if (!bt) {
    return <EmptyNote>{btError ? t('taskbar.bluetooth_bilgisi_okunamadi_bterror', { btError }) : t('common.yukleniyor_2')}</EmptyNote>;
  }
  if (!bt.ok) {
    return <EmptyNote>{t('taskbar.bluetooth_bilgisi_okunamadi', { btErrorText: btErrorText(bt.error) })}</EmptyNote>;
  }

  const devices = bt.devices || [];
  const connected = devices.filter((d) => d.connected === true);
  const paired = devices.filter((d) => d.connected !== true);
  const show = (d) => (
    <Slide key={idOf(d)}><Device device={d} busy={Boolean(d.address && btBusy[d.address])} hidden={btHidden} readonly={readonly} onAction={onAction} /></Slide>
  );
  return (
    <div className="flex h-full flex-col gap-2 pt-1">
      {readonly && <p className="shrink-0 rounded-[18px] bg-muted px-3.5 py-2.5 text-[11.5px] leading-4 text-muted-foreground" role="note">{t('taskbar.salt_okunur_liste_bterrortext', { btErrorText: btErrorText(bt.error) })}</p>}
      {connected.length > 0 && <div className="flex shrink-0 flex-col gap-2">{connected.map(show)}</div>}
      <section aria-label={t('taskbar.eslesmis_cihazlar')} className={cn(TILE, 'flex min-h-0 flex-1 flex-col p-1.5')}>
        <header className="flex h-8 shrink-0 items-center gap-2 px-2">
          <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{t('taskbar.eslesmis_cihazlar')}</h3>
          {!readonly && !connected.length && <span className="shrink-0 text-[11px] text-muted-foreground">{t('taskbar.bagli_cihaz_yok')}</span>}
        </header>
        <div className="dex-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          {paired.length ? paired.map(show) : <EmptyNote className="px-2">{t('taskbar.eslesmis_baska_cihaz_yok')}</EmptyNote>}
        </div>
        <p className="shrink-0 border-t border-border/60 px-2 pb-1 pt-2 text-[11px] leading-[15px] text-muted-foreground">
          {bt.name && `${t('taskbar.telefonun_gorunen_adi_name', { name: bt.name })}. `}{t('taskbar.yeni_cihaz_eslestirmek_icin_telefonun')}
        </p>
      </section>
    </div>
  );
}
