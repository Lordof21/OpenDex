// "Cihaz bağla" — bağlanmanın TEK penceresi (docs/design/DEVICE_MANAGER.md K5), tepsi panelinin dilinde.
//
//   Sol: Cihazlarım — şu an bağlı olan, bu bilgisayarda görünenler (USB'ye takılı / ağda açık hat), kayıtlılar, ve USB ile
//        bağlanma yönergesi (kablo takılınca telefon listede kendiliğinden belirir).
//   Sağ: Yeni cihaz ekle — QR · 6 haneli kod · 5555/USB (wireless/QrPairing.jsx).
//
// Dil: zemin üstünde yuvarlak kartlar (rounded-2xl), mürekkep (bg-primary) seçilen şeyi taşır, ikonlar kendi çizgileriyle oynar,
// düğmeler hap biçiminde. Açılır: ilk açılışta cihaz yoksa, kullanıcı bağlantıyı kesince (otomatik bağlanma duraklatılmışken) ve
// Cihaz Merkezi'ndeki "+" ile. Bir cihaz bağlanınca kendiliğinden kapanır (App.jsx).
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Cable, CheckCircle2, PauseCircle, Plus, Smartphone, X } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { Kick } from '../ui/Kick.jsx';
import { cn } from '../lib/utils.js';
import { CARD } from '../flyout/parts.jsx';
import { useDevices, useWatchKnownDevices } from './useDevices.js';
import { DeviceInteractionProvider } from './DeviceInteractions.jsx';
import { DeviceSection } from './DeviceList.jsx';
import { COLLAPSE } from './DeviceParts.jsx';
import PairingMethods from '../wireless/QrPairing.jsx';
import { t } from '../i18n/index.js';

const CARD_LAYOUT = { layout: true, transition: { layout: { duration: 0.32, ease: [0.32, 0.72, 0, 1] } } };

export default function ConnectDialog({ open, onClose }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      label={t('devices.connect_device')}
      align="top"
      overlayClassName="p-3 pb-10 pt-6 sm:p-6 sm:pt-10"
      className="relative flex max-w-[880px] shrink-0 flex-col overflow-hidden rounded-[24px]"
      cardProps={CARD_LAYOUT}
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
  const usbWaiting = !devices.all.some((g) => g.links.some((l) => l.transport === 'usb'));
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

      <div className="grid min-h-0 grid-cols-1 gap-3 px-3 pb-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
        {/* ── Cihazlarım ─────────────────────────────────────────────── */}
        <section aria-label={t('devices.my_devices')} className="flex min-w-0 flex-col gap-2.5 rounded-[20px] bg-muted/50 p-2.5">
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

          {active && <DeviceSection title={t('devices.section_connected')} groups={[active]} />}
          <DeviceSection title={t('devices.section_nearby')} groups={nearby} />
          <DeviceSection title={t('taskbar.kayitli_cihazlar')} groups={saved} />

          {empty && (
            <p className="px-2 text-[11px] leading-relaxed text-muted-foreground">{t('devices.empty_body')}</p>
          )}

          <UsbCard waiting={usbWaiting} />
        </section>

        {/* ── Yeni cihaz ekle ────────────────────────────────────────── */}
        <section aria-label={t('devices.add_new_device')} className="min-w-0 px-1.5 pt-1">
          <h3 className="mb-2.5 flex items-center gap-1.5 px-0.5 text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">
            <Plus className="size-3.5 text-muted-foreground" strokeWidth={2.2} />
            {t('devices.add_new_device')}
          </h3>
          <PairingMethods />
        </section>
      </div>
    </DeviceInteractionProvider>
  );
}

/** USB ile bağlanma: kablo yokken nabız atan bir "bekleniyor" halkası, kablo takılıyken mürekkep dolu bir onay. */
function UsbCard({ waiting }) {
  return (
    <div className={cn(CARD, 'mt-auto p-3')}>
      <div className="flex items-start gap-3">
        <span className={cn('relative grid size-9 shrink-0 place-items-center rounded-full', waiting ? 'text-info' : 'text-primary-foreground')}>
          {waiting && <span className="device-await absolute inset-0 rounded-full" aria-hidden="true" />}
          <AnimatePresence initial={false}>
            {!waiting && (
              <motion.span key="ink" aria-hidden="true" className="absolute inset-0 rounded-full bg-primary" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} />
            )}
          </AnimatePresence>
          <span className={cn('relative grid size-9 place-items-center rounded-full', waiting && 'bg-card ring-1 ring-border/70')}>
            <Kick on={!waiting}>
              {waiting ? <Cable className="size-4" strokeWidth={1.8} /> : <CheckCircle2 className="size-4" strokeWidth={2} />}
            </Kick>
          </span>
        </span>
        <div className="min-w-0">
          <p className="text-[12px] font-semibold leading-5 text-foreground">{t('devices.usb_title')}</p>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {waiting ? t('devices.usb_waiting') : t('devices.usb_present')}
          </p>
          <ol className="mt-2 space-y-1 text-[10.5px] leading-4 text-muted-foreground">
            {[t('devices.usb_step_1'), t('devices.usb_step_2'), t('devices.usb_step_3')].map((step, i) => (
              <li key={step} className="flex items-start gap-2">
                <span className="grid size-4 shrink-0 place-items-center rounded-full bg-muted text-[9px] font-bold tabular-nums text-foreground/70">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
