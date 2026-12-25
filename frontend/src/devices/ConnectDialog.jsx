// "Cihaz bağla" — bağlanmanın TEK penceresi (docs/design/DEVICE_MANAGER.md K5), tepsi panelinin dilinde.
//
//   Sol: Cihazlarım — şu an bağlı olan, bu bilgisayarda görünenler (USB'ye takılı / ağda açık hat), kayıtlılar, ve ağda
//        beklenen eşleşmiş telefon.
//   Sağ: Yeni cihaz ekle — kabloyla (önerilen) ya da kablosuz (wireless/QrPairing.jsx).
//
// Dil: zemin üstünde yuvarlak kartlar (rounded-2xl), mürekkep (bg-primary) seçilen şeyi taşır, ikonlar kendi çizgileriyle oynar,
// düğmeler hap biçiminde. Açılır: ilk açılışta cihaz yoksa, kullanıcı bağlantıyı kesince (otomatik bağlanma duraklatılmışken) ve
// Cihaz Merkezi'ndeki "+" ile. Bir cihaz bağlanınca kendiliğinden kapanır (App.jsx).
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { PauseCircle, Plus, Smartphone, Wifi, X } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { Kick } from '../ui/Kick.jsx';
import { cn } from '../lib/utils.js';
import { CARD } from '../flyout/parts.jsx';
import { usbState } from './deviceModel.js';
import { useDeviceHubStore } from './deviceHubStore.js';
import { useDevices, useWatchKnownDevices } from './useDevices.js';
import { DeviceInteractionProvider } from './DeviceInteractions.jsx';
import { DeviceSection } from './DeviceList.jsx';
import { COLLAPSE } from './DeviceParts.jsx';
import PairingMethods from '../wireless/QrPairing.jsx';
import { t } from '../i18n/index.js';

export default function ConnectDialog({ open, onClose }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      label={t('devices.connect_device')}
      align="top"
      overlayClassName="p-3 pb-10 pt-6 sm:p-6 sm:pt-10"
      // One size, whatever is shown in it: a page that is longer scrolls inside.
      className="relative flex h-[min(660px,calc(100vh-5rem))] max-w-[880px] shrink-0 flex-col overflow-hidden rounded-[24px]"
    >
      <ConnectDialogBody onClose={onClose} />
    </Dialog>
  );
}

function ConnectDialogBody({ onClose }) {
  useWatchKnownDevices();
  const devices = useDevices();
  const { active, nearby, saved, session } = devices;
  const paused = Boolean(session?.autoConnectPaused);
  const lookingFor = active || paused ? null : session?.lookingFor;
  const empty = !active && !nearby.length && !saved.length;

  const subtitle = paused
    ? t('devices.dialog_sub_paused')
    : active
    ? t('devices.dialog_sub_connected', { name: active.name })
    : t('devices.dialog_sub_first');

  return (
    <DeviceInteractionProvider groups={devices.all} active={active}>
      <header className="flex shrink-0 select-none items-center gap-3 px-5 pb-3 pt-4">
        {/* The ink badge: the phone gives a turn whenever one connects. */}
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
          <Kick on={Boolean(active)}><Smartphone className="size-[18px]" strokeWidth={1.8} /></Kick>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground">{t('devices.connect_device')}</h2>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={subtitle}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="truncate text-[11px] leading-4 text-muted-foreground"
            >
              {subtitle}
            </motion.p>
          </AnimatePresence>
        </div>
        <IconButton label={t('common.kapat')} size="sm" danger="close" tooltipPosition="bottom" tooltipAlign="end" onClick={onClose} shape="full">
          <X />
        </IconButton>
      </header>

      <div className="dex-scroll grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto px-3 pb-3 md:grid-rows-1 md:overflow-hidden md:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
        {/* ── Cihazlarım ─────────────────────────────────────────────── */}
        <section aria-label={t('devices.my_devices')} className="dex-scroll flex min-w-0 flex-col gap-2.5 rounded-[20px] bg-muted/50 p-2.5 md:min-h-0 md:overflow-y-auto">
          <h3 className="px-2 pt-1 text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">{t('devices.my_devices')}</h3>

          <AnimatePresence initial={false}>
            {paused && (
              <motion.p key="paused" {...COLLAPSE} className="overflow-hidden">
                <span className={cn(CARD, 'flex items-start gap-2.5 px-3 py-2.5 text-[11px] leading-snug text-muted-foreground')}>
                  <PauseCircle className="mt-px size-4 shrink-0 text-foreground/70" strokeWidth={1.8} />
                  <span>{t('devices.paused_body')}</span>
                </span>
              </motion.p>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {lookingFor && (
              <motion.div key="looking" {...COLLAPSE} className="overflow-hidden">
                <div role="status" className={cn(CARD, 'flex items-center gap-3 p-2.5')}>
                  <span className="relative grid size-10 shrink-0 place-items-center rounded-full text-info">
                    <span className="device-await absolute inset-0 rounded-full" aria-hidden="true" />
                    <Wifi className="size-[18px]" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-foreground">{t('pair.looking', { name: lookingFor })}</span>
                    <span className="block text-[11.5px] leading-[16px] text-muted-foreground">{t('pair.looking_help')}</span>
                  </span>
                  <button type="button" onClick={() => useDeviceHubStore.getState().stopLooking()} className="h-8 shrink-0 cursor-pointer rounded-full bg-muted px-3 text-[11.5px] font-semibold text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">{t('pair.stop')}</button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {active && <DeviceSection title={t('devices.section_connected')} groups={[active]} />}
          <DeviceSection title={t('devices.section_nearby')} groups={nearby} />
          <DeviceSection title={t('taskbar.kayitli_cihazlar')} groups={saved} />

          {empty && (
            <p className="px-2 text-[11.5px] leading-relaxed text-muted-foreground">{t('devices.empty_body')}</p>
          )}

        </section>

        {/* ── Yeni cihaz ekle ────────────────────────────────────────── */}
        <section aria-label={t('devices.add_new_device')} className="flex min-w-0 flex-col px-1.5 pt-1 md:min-h-0">
          <h3 className="mb-2.5 flex items-center gap-1.5 px-0.5 text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">
            <Plus className="size-3.5 text-muted-foreground" strokeWidth={2.2} />
            {t('devices.add_new_device')}
          </h3>
          <PairingMethods usb={usbState(devices.all)} className="md:min-h-0 md:flex-1" />
        </section>
      </div>
    </DeviceInteractionProvider>
  );
}
