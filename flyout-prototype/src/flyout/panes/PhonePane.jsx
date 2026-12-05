// Telefon sekmesi — "telefonum nasıl". Durum kartı · 8 yalnız-simge anahtar + tek canlı durum satırı · ses balonu ·
// şimdi çalıyor (yalnız bir şey çalarken) · en çok 3 kısayol. Wi-Fi / Bluetooth / pil ayrıntısı panel içinde "‹ Geri" ile açılır.
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownUp,
  Bluetooth,
  Car,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Flashlight,
  FlashlightOff,
  Folder,
  Headphones,
  Loader2,
  Lock,
  Moon,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Watch,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn.js';
import { BT_DEVICES, WIFI_NETWORKS } from '../../mock/device.js';
import { MediaCard } from '../media/MediaCard.jsx';
import { MediaView } from '../media/MediaView.jsx';
import { PhoneScreenOffIcon, SignalArcs } from '../icons.jsx';
import { batteryTone } from '../model.js';
import { useFlyoutContext } from '../FlyoutContext.js';
import { useFly } from '../store.js';
import { IconButton, SectionLabel, Slider, Switch } from '../ui/controls.jsx';

const slide = (dir) => ({
  initial: { opacity: 0, x: 12 * dir },
  animate: { opacity: 1, x: 0, transition: { duration: 0.16, ease: [0, 0, 0, 1] } },
  exit: { opacity: 0, x: -12 * dir, transition: { duration: 0.1 } },
});

export function PhonePane() {
  const view = useFly((s) => s.phoneView);
  return (
    <AnimatePresence mode="wait" initial={false}>
      {view === 'wifi' && <WifiView key="wifi" />}
      {view === 'bluetooth' && <BluetoothView key="bt" />}
      {view === 'battery' && <BatteryView key="battery" />}
      {view === 'media' && (
        <motion.div key="media" {...slide(1)} className="h-full">
          <MediaView />
        </motion.div>
      )}
      {!view && <PhoneMain key="main" />}
    </AnimatePresence>
  );
}

// KAYDIRMASIZ yerleşim. Gövde 461 px (panel 560 − 2 kenar − başlık 56 − sekmeler 41; alt şerit yok):
//   üst 12 · durum kartı 87 · 20 · anahtarlar 126 · 20 · medya kartı 80 · 20 · kısayollar 56 · alt 16  = 437 px
function PhoneMain() {
  return (
    <motion.div {...slide(-1)} className="flex min-h-full flex-col gap-5 px-4 pb-4 pt-3">
      <StatusCard />
      <Toggles />
      <MediaCard />
      <Shortcuts />
    </motion.div>
  );
}

// ── Durum kartı (85 px: 12 · 24 · 10 · 5 · 8 · 14 · 12) ───────────────────────────────────────────────────────
function StatusCard() {
  const device = useFly((s) => s.device);
  const api = useFly.getState();
  const tone = batteryTone(device.battery);
  const filled = Math.max(1, Math.ceil(device.battery / 10));
  const hot = device.tempC >= 42;
  return (
    <button
      type="button"
      onClick={() => api.setPhoneView('battery')}
      aria-label={`Pil %${device.battery}${device.charging ? ', şarj oluyor' : ''}. Ayrıntılar`}
      className="fly-focus group block w-full shrink-0 rounded-[8px] border border-border/60 bg-flyout-card p-3 text-left transition-colors duration-150 hover:bg-accent/30"
    >
      <span className="flex h-6 items-center justify-between">
        <span className="flex items-baseline gap-[2px] tabular-nums">
          <span className="text-[13px] font-semibold leading-none text-muted-foreground">%</span>
          <span className="text-[22px] font-bold leading-none tracking-[-0.02em]">{device.battery}</span>
        </span>
        <span className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
          {device.charging && <Zap className="size-3 fill-current text-foreground" strokeWidth={1.8} />}
          {device.charging ? 'Şarj oluyor' : 'Pil'}
          <ChevronRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={2.2} />
        </span>
      </span>
      <span className="mt-2.5 flex h-[5px] gap-[3px]" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => {
          const on = i < filled;
          const last = on && i === filled - 1;
          return (
            <motion.span
              key={i}
              className={cn(
                'block flex-1 rounded-full',
                !on && 'bg-accent',
                on && tone === 'ok' && 'bg-primary',
                on && tone === 'warning' && 'bg-warning',
                on && tone === 'critical' && 'bg-destructive',
              )}
              animate={last && device.charging ? { opacity: [1, 0.35, 1] } : { opacity: 1 }}
              transition={last && device.charging ? { repeat: Infinity, duration: 1.8, ease: 'easeInOut' } : { duration: 0.2 }}
            />
          );
        })}
      </span>
      <span className="mt-2 block h-[14px] truncate text-[11px] leading-[14px] text-muted-foreground">
        <span className={cn(hot && 'font-semibold text-warning-text')}>
          {device.tempC} °C{hot ? ' · sıcak' : ''}
        </span>
        {' · '}Yük {device.load} · {device.transport === 'usb' ? device.link : 'Wi-Fi 6'} · {device.latencyMs} ms
      </span>
    </button>
  );
}

// ── Anahtarlar ───────────────────────────────────────────────────────────────────────────────────────────────
const TOGGLES = [
  { key: 'wifi', label: 'Wi-Fi', icon: Wifi, offIcon: WifiOff, detail: 'wifi' },
  { key: 'bluetooth', label: 'Bluetooth', icon: Bluetooth, detail: 'bluetooth' },
  { key: 'data', label: 'Mobil veri', icon: ArrowDownUp },
  { key: 'sound', label: 'Ses', icon: Volume2, offIcon: VolumeX },
  { key: 'dnd', label: 'Rahatsız etme', icon: Moon },
  { key: 'flashlight', label: 'Fener', icon: Flashlight, offIcon: FlashlightOff },
  { key: 'screenOff', label: 'Telefon ekranını kapat', icon: PhoneScreenOffIcon },
  { key: 'awake', label: 'Ekranı uyanık tut', icon: Sun },
];

function useCaption(key) {
  const toggles = useFly((s) => s.toggles);
  const wifiSsid = useFly((s) => s.wifiSsid);
  const btConnected = useFly((s) => s.btConnected);
  const volume = useFly((s) => s.volume);
  const on = toggles[key];
  switch (key) {
    case 'wifi':
      return ['Wi-Fi', on ? `${wifiSsid} · güçlü` : 'kapalı'];
    case 'bluetooth': {
      if (!on) return ['Bluetooth', 'kapalı'];
      const names = BT_DEVICES.filter((d) => btConnected.includes(d.id)).map((d) => d.name);
      return ['Bluetooth', names.length ? `${names.join(', ')} bağlı` : 'açık · bağlı cihaz yok'];
    }
    case 'data':
      return ['Mobil veri', on ? 'açık · 4.5G' : 'kapalı'];
    case 'sound':
      return ['Ses', on ? `Medya · %${volume}` : 'sessize alındı'];
    case 'dnd':
      return ['Rahatsız etme', on ? 'açık · bildirimler sessiz' : 'kapalı'];
    case 'flashlight':
      return ['Fener', on ? 'açık' : 'kapalı'];
    case 'screenOff':
      return ['Telefon ekranı', on ? 'yansıtırken kapalı' : 'açık kalıyor'];
    case 'awake':
      return ['Ekranı uyanık tut', on ? 'açık' : 'kapalı'];
    default:
      return ['', ''];
  }
}

function Toggles() {
  const toggles = useFly((s) => s.toggles);
  const api = useFly.getState();
  const [hover, setHover] = useState(null);
  const [last, setLast] = useState(null);
  const [title, value] = useCaption(hover ?? last ?? 'wifi');

  const flip = (key) => {
    api.toggle(key);
    setLast(key);
  };

  return (
    // 126 px: 44 · 12 · 44 · 10 · 16
    <section aria-label="Hızlı anahtarlar" className="shrink-0">
      <div className="grid grid-cols-4 justify-items-center gap-y-3">
        {TOGGLES.map((t) =>
          t.key === 'sound' ? (
            <SoundToggle key={t.key} def={t} onHover={setHover} onChanged={() => setLast('sound')} />
          ) : (
            <ToggleButton key={t.key} def={t} on={toggles[t.key]} onFlip={() => flip(t.key)} onHover={setHover} />
          ),
        )}
      </div>
      <p className="mt-[10px] h-4 truncate text-center text-[11px] leading-4 text-muted-foreground" aria-live="polite">
        <span className="font-semibold text-foreground/80">{title}</span>
        {value && ` · ${value}`}
      </p>
    </section>
  );
}

function ToggleButton({ def, on, onFlip, onHover, children, buttonProps }) {
  const api = useFly.getState();
  const Icon = !on && def.offIcon ? def.offIcon : def.icon;
  return (
    <div className="relative" onMouseEnter={() => onHover(def.key)} onMouseLeave={() => onHover(null)}>
      <button
        type="button"
        aria-pressed={on}
        aria-label={def.label}
        onClick={onFlip}
        onFocus={() => onHover(def.key)}
        onBlur={() => onHover(null)}
        onContextMenu={(e) => {
          if (!def.detail) return;
          e.preventDefault();
          api.setPhoneView(def.detail);
        }}
        className={cn(
          'fly-focus flex size-11 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.94]',
          on ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'bg-accent/75 text-foreground hover:bg-accent',
        )}
        {...buttonProps}
      >
        <Icon className="size-[18px]" strokeWidth={1.9} />
      </button>
      {def.detail && (
        <button
          type="button"
          aria-label={`${def.label} ayrıntıları`}
          title={`${def.label} ayrıntıları`}
          onClick={() => api.setPhoneView(def.detail)}
          className="fly-focus absolute -bottom-[3px] -right-[3px] flex size-4 items-center justify-center rounded-full bg-flyout text-muted-foreground shadow-[0_0_0_1px_var(--border),0_1px_2px_rgb(0_0_0/0.12)] transition-colors hover:text-foreground"
        >
          <ChevronRight className="size-2.5" strokeWidth={3} />
        </button>
      )}
      {children}
    </div>
  );
}

const BALLOON_W = 236;
const BALLOON_H = 44;

// Ses: tık = sessize al/aç · üstüne gelince (120 ms) balon sürgü · tekerlek ±5 · ok tuşları ±5.
function SoundToggle({ def, onHover, onChanged }) {
  const on = useFly((s) => s.toggles.sound);
  const volume = useFly((s) => s.volume);
  const api = useFly.getState();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const balloonRef = useRef(null);
  const timers = useRef({});
  const { rootRef } = useFlyoutContext();

  // Balon panelin KÖK katmanına çizilir (kaydırma alanı onu kırpmasın) ve panelin kenarlarına sıkıştırılır;
  // ok her zaman ses düğmesinin ortasını gösterir.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const root = rootRef.current?.getBoundingClientRect();
      const btn = wrapRef.current?.getBoundingClientRect();
      if (!root || !btn) return;
      const center = btn.left + btn.width / 2 - root.left;
      const left = Math.max(8, Math.min(center - BALLOON_W / 2, root.width - BALLOON_W - 8));
      setPos({ left, top: btn.top - root.top - BALLOON_H - 10, arrow: center - left });
    };
    place();
    const pane = wrapRef.current?.closest('[data-scroll-pane]');
    const close = () => setOpen(false);
    pane?.addEventListener('scroll', close, { passive: true });
    return () => pane?.removeEventListener('scroll', close);
  }, [open, rootRef]);

  const show = (delay) => {
    clearTimeout(timers.current.close);
    clearTimeout(timers.current.open);
    timers.current.open = setTimeout(() => setOpen(true), delay);
  };
  const hide = (delay) => {
    clearTimeout(timers.current.open);
    clearTimeout(timers.current.close);
    timers.current.close = setTimeout(() => setOpen(false), delay);
  };
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);

  const nudge = (delta) => {
    api.setVolume(useFly.getState().volume + delta);
    onChanged();
    show(0);
  };

  useEffect(() => {
    const el = wrapRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      nudge(e.deltaY < 0 ? 5 : -5);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const LowIcon = volume < 40 ? Volume1 : Volume2;
  const shownDef = { ...def, icon: on && volume > 0 ? LowIcon : VolumeX };

  return (
    <div
      ref={wrapRef}
      className="relative"
      onMouseEnter={() => show(120)}
      onMouseLeave={() => hide(180)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !balloonRef.current?.contains(e.relatedTarget)) hide(0);
      }}
    >
      <ToggleButton
        def={shownDef}
        on={on && volume > 0}
        onHover={onHover}
        onFlip={() => {
          api.toggle('sound');
          onChanged();
        }}
        buttonProps={{
          'aria-haspopup': 'true',
          'aria-expanded': open,
          onFocus: () => {
            onHover('sound');
            show(0);
          },
          onKeyDown: (e) => {
            const map = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5 };
            if (e.key in map) {
              e.preventDefault();
              nudge(map[e.key]);
            }
          },
        }}
      />
      {rootRef.current &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <div
                ref={balloonRef}
                className="absolute z-30"
                style={{ left: pos.left, top: pos.top }}
                onMouseEnter={() => show(0)}
                onMouseLeave={() => hide(180)}
                onBlur={(e) => {
                  if (!balloonRef.current?.contains(e.relatedTarget) && !wrapRef.current?.contains(e.relatedTarget)) hide(0);
                }}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.12, ease: [0, 0, 0, 1] } }}
                  exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.09 } }}
                  style={{ transformOrigin: `${pos.arrow}px 100%`, width: BALLOON_W, height: BALLOON_H }}
                  className="relative flex items-center gap-1.5 rounded-[8px] border border-border/80 bg-popover py-1.5 pl-1.5 pr-1 shadow-[0_12px_32px_-6px_rgb(0_0_0/0.25),0_2px_6px_rgb(0_0_0/0.08)]"
                >
                  {/* Görünmez köprü: imleç düğmeden balona geçerken balon kapanmasın. */}
                  <span className="absolute top-full h-3 w-14 -translate-x-1/2" style={{ left: pos.arrow }} aria-hidden="true" />
                  <IconButton
                    label={on ? 'Sessize al' : 'Sesi aç'}
                    className="size-7"
                    onClick={() => {
                      api.toggle('sound');
                      onChanged();
                    }}
                  >
                    {on && volume > 0 ? <LowIcon className="size-4" strokeWidth={2} /> : <VolumeX className="size-4" strokeWidth={2} />}
                  </IconButton>
                  <div className="min-w-0 flex-1">
                    <Slider
                      value={on ? volume : 0}
                      label="Telefon medya sesi"
                      onChange={(v) => {
                        api.setVolume(v);
                        onChanged();
                      }}
                    />
                  </div>
                  <span className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums text-foreground/85">%{on ? volume : 0}</span>
                  <IconButton label="Mikser ve ses çıkışı" className="size-7" onClick={() => api.showToast('Mikser açılır · çıkış: Telefon / PC / İkisi')}>
                    <SlidersHorizontal className="size-[15px]" strokeWidth={2} />
                  </IconButton>
                  <span
                    className="absolute -bottom-[5px] size-2.5 -translate-x-1/2 rotate-45 border-b border-r border-border/80 bg-popover"
                    style={{ left: pos.arrow }}
                    aria-hidden="true"
                  />
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          rootRef.current,
        )}
    </div>
  );
}

// ── Kısayollar (56 px: başlık 12 · 8 · 36; üçüncü sütun "Telefon ekranı" sığsın diye biraz geniş) ─────────────
function Shortcuts() {
  const api = useFly.getState();
  const items = [
    { id: 'files', label: 'Dosyalar', icon: Folder, onClick: () => api.showToast('OpenDeX Dosyalar açılır') },
    { id: 'clip', label: 'Pano', icon: Clipboard, onClick: () => api.showToast('Pano: son kopyalanan “Toplantı 15:00’te” · telefona gönderildi') },
    { id: 'screen', label: 'Telefon ekranı', icon: Smartphone, onClick: api.openPhoneScreen },
  ];
  return (
    <nav aria-labelledby="fly-short" className="shrink-0">
      <SectionLabel id="fly-short">Kısayollar</SectionLabel>
      <div className="grid grid-cols-[1fr_1fr_1.3fr] gap-2">
        {items.map(({ id, label, icon: Icon, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className="fly-focus flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[8px] border border-border/70 bg-flyout px-2 text-[11.5px] font-semibold transition-colors duration-150 hover:bg-accent/40 active:bg-accent/65"
          >
            <Icon className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={1.9} />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

// ── Ayrıntı görünümleri ──────────────────────────────────────────────────────────────────────────────────────
function SubView({ title, right, children }) {
  const api = useFly.getState();
  const backRef = useRef(null);
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);
  return (
    <motion.div {...slide(1)} className="min-h-full">
      <div data-sticky-head className="fly-sticky sticky top-0 z-10 flex h-12 items-center gap-1 px-2">
        <IconButton ref={backRef} label="Geri" onClick={() => api.setPhoneView(null)}>
          <ChevronLeft className="size-[18px]" strokeWidth={2.2} />
        </IconButton>
        <h3 className="flex-1 truncate text-[13px] font-semibold">{title}</h3>
        <div className="pr-2">{right}</div>
      </div>
      <div className="px-4 pb-4 pt-1">{children}</div>
    </motion.div>
  );
}

function WifiView() {
  const on = useFly((s) => s.toggles.wifi);
  const ssid = useFly((s) => s.wifiSsid);
  const joining = useFly((s) => s.wifiJoining);
  const api = useFly.getState();
  const current = WIFI_NETWORKS.find((n) => n.ssid === ssid);
  const others = WIFI_NETWORKS.filter((n) => n.ssid !== ssid);
  return (
    <SubView title="Wi-Fi" right={<Switch checked={on} onChange={() => api.toggle('wifi')} label="Wi-Fi" />}>
      {!on ? (
        <EmptyNote icon={WifiOff} text="Telefonun Wi-Fi'ı kapalı." />
      ) : (
        <>
          <SectionLabel>Bağlı</SectionLabel>
          <NetRow net={current} connected />
          <div className="mt-5">
            <SectionLabel>Kullanılabilir ağlar</SectionLabel>
            <div className="-mx-1 space-y-0.5">
              {others.map((net) => (
                <NetRow key={net.ssid} net={net} joining={joining === net.ssid} onClick={() => api.joinWifi(net.ssid)} />
              ))}
            </div>
          </div>
          <p className="mt-5 text-[10.5px] leading-4 text-muted-foreground">
            Telefonun Wi-Fi'ı değişir; bilgisayarınki etkilenmez. Kablosuz bağlıysan ağ değişince bağlantı kısa süre kopabilir.
          </p>
        </>
      )}
    </SubView>
  );
}

function NetRow({ net, connected, joining, onClick }) {
  const Tag = connected ? 'div' : 'button';
  return (
    <Tag
      {...(connected ? {} : { type: 'button', onClick })}
      className={cn(
        'flex h-11 w-full items-center gap-3 rounded-[7px] px-2 text-left',
        connected ? 'bg-flyout-card ring-1 ring-border/60' : 'fly-focus transition-colors hover:bg-accent/40',
      )}
    >
      <SignalArcs level={net.signal} className="size-[18px] shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium">{net.ssid}</span>
        <span className="block text-[10.5px] text-muted-foreground">
          {connected ? 'Bağlı · güvenli' : joining ? 'Bağlanıyor…' : net.secure ? 'Güvenli' : 'Açık ağ'}
        </span>
      </span>
      {connected && <Check className="size-4 shrink-0" strokeWidth={2.4} />}
      {joining && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
      {!connected && !joining && net.secure && <Lock className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2} />}
    </Tag>
  );
}

function BluetoothView() {
  const on = useFly((s) => s.toggles.bluetooth);
  const connected = useFly((s) => s.btConnected);
  const api = useFly.getState();
  const icons = { headphones: Headphones, watch: Watch, car: Car };
  return (
    <SubView title="Bluetooth" right={<Switch checked={on} onChange={() => api.toggle('bluetooth')} label="Bluetooth" />}>
      {!on ? (
        <EmptyNote icon={Bluetooth} text="Telefonun Bluetooth'u kapalı." />
      ) : (
        <>
          <SectionLabel>Telefonun cihazları</SectionLabel>
          <div className="-mx-1 space-y-0.5">
            {BT_DEVICES.map((d) => {
              const Icon = icons[d.kind];
              const isOn = connected.includes(d.id);
              return (
                <div key={d.id} className="flex h-11 items-center gap-3 rounded-[7px] px-2">
                  <span className={cn('flex size-7 items-center justify-center rounded-full', isOn ? 'bg-primary text-primary-foreground' : 'bg-accent/75')}>
                    <Icon className="size-[15px]" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium">{d.name}</span>
                    <span className="block text-[10.5px] text-muted-foreground">
                      {isOn ? `Bağlı${d.battery != null ? ` · pil %${d.battery}` : ''}` : 'Kayıtlı'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => api.toggleBt(d.id)}
                    className="fly-focus h-7 shrink-0 rounded-[6px] border border-border/80 px-2.5 text-[11px] font-semibold hover:bg-accent/45"
                  >
                    {isOn ? 'Bağlantıyı kes' : 'Bağlan'}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </SubView>
  );
}

function BatteryView() {
  const device = useFly((s) => s.device);
  const hot = device.tempC >= 42;
  const rows = [
    ['Durum', device.charging ? `Şarj oluyor · ${device.transport === 'usb' ? 'USB' : 'kablosuz şarj yok'}` : 'Pilden çalışıyor'],
    ['Pil sağlığı', 'İyi · %92'],
    ['Sıcaklık', `${device.tempC} °C${hot ? ' · telefon ısındı' : ' · normal'}`, hot],
    ['Telefon yükü', `${device.load[0].toLocaleUpperCase('tr')}${device.load.slice(1)} · işlemci %${hot ? 71 : 18}`, hot],
    ...(device.charging ? [['Tahmini dolum', '~40 dk']] : []),
    ['Bağlantı', `${device.transport === 'usb' ? device.link : 'Wi-Fi 6'} · ${device.latencyMs} ms gecikme`],
  ];
  return (
    <SubView title="Pil ve telefon durumu">
      <div className="flex items-baseline gap-1 tabular-nums">
        <span className="text-[17px] font-semibold text-muted-foreground">%</span>
        <span className="text-[34px] font-bold leading-10 tracking-[-0.02em]">{device.battery}</span>
      </div>
      <dl className="mt-3 divide-y divide-border/60 rounded-[8px] border border-border/60 bg-flyout-card">
        {rows.map(([k, v, warn]) => (
          <div key={k} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <dt className="text-[11.5px] text-muted-foreground">{k}</dt>
            <dd className={cn('truncate text-right text-[11.5px] font-semibold', warn && 'text-warning-text')}>{v}</dd>
          </div>
        ))}
      </dl>
      {hot && (
        <p className="mt-3 rounded-[7px] bg-warning/15 px-3 py-2 text-[11px] leading-4 text-warning-text">
          Telefon ısınıyor. Açık pencere sayısını azaltmak ya da akış kalitesini düşürmek yardımcı olur.
        </p>
      )}
    </SubView>
  );
}

function EmptyNote({ icon: Icon, text }) {
  return (
    <div className="flex flex-col items-center pt-8 text-center">
      <span className="mb-3 flex size-11 items-center justify-center rounded-full bg-flyout-card text-muted-foreground">
        <Icon className="size-5" strokeWidth={1.7} />
      </span>
      <p className="text-[12px] text-muted-foreground">{text}</p>
    </div>
  );
}
