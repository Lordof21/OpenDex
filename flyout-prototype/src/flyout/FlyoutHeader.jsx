// Başlık (her sekmede aynı): hangi telefona, nasıl bağlısın + ⋯ menüsü. 5555 açıksa uyarı burada, sekmeleri örtmeden.
import { AnimatePresence } from 'framer-motion';
import { Bug, ChevronDown, Download, Ellipsis, LayoutDashboard, Plus, Power, Settings2, ShieldAlert, Smartphone, Unplug } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '../lib/cn.js';
import { SAVED_PHONES } from '../mock/device.js';
import { headerSubline } from './model.js';
import { useFly } from './store.js';
import { IconButton } from './ui/controls.jsx';
import { Menu } from './ui/Menu.jsx';

export function FlyoutHeader() {
  const device = useFly((s) => s.device);
  const conn = useFly((s) => s.conn);
  const insecure5555 = useFly((s) => s.insecure5555);
  const mode = useFly((s) => s.mode);
  const hasVisibleWindow = useFly((s) => s.windows.some((w) => w.location === 'pc' && !w.minimized));
  const api = useFly.getState();

  const [menu, setMenu] = useState(null);
  const moreRef = useRef(null);
  const phoneRef = useRef(null);

  const background = conn === 'connected' && mode === 'window' && !hasVisibleWindow;
  const sub = headerSubline({ device, conn, insecure5555, background });
  const disconnected = conn === 'disconnected';
  const dot = conn === 'connected' ? (insecure5555 ? 'bg-warning' : 'bg-success') : conn === 'disconnected' ? 'bg-muted-foreground/45' : 'bg-warning';
  const canSwitch = !disconnected && SAVED_PHONES.length > 1;

  const moreItems = [
    { id: 'settings', label: 'Tüm ayarlar', icon: Settings2, onSelect: () => api.showToast('OpenDeX ayarları açılır') },
    {
      id: 'updates',
      label: 'Güncellemeler',
      sub: 'Sürüm 0.9.4 hazır',
      icon: Download,
      dot: true,
      onSelect: () => api.showToast('Güncellemeler uygulaması açılır'),
    },
    { id: 'report', label: 'Sorun bildir', icon: Bug, onSelect: () => api.showToast('Tanı raporu hazırlanıyor…') },
    ...(disconnected ? [] : [{ id: 'disconnect', label: 'Bağlantıyı kes', icon: Unplug, onSelect: api.disconnect }]),
    { separator: true },
    { id: 'quit', label: "OpenDeX'ten çık", icon: Power, tone: 'danger', onSelect: api.quitApp },
  ];

  const phoneItems = [
    { heading: 'Telefonlar' },
    ...SAVED_PHONES.map((p) => ({
      id: p.id,
      label: p.name,
      sub: p.id === device.id ? 'Şu an bağlı' : `${p.via} · son: ${p.lastSeen}`,
      checked: p.id === device.id,
      onSelect: () => api.switchPhone(p.id),
    })),
    { separator: true },
    { id: 'add', label: 'Yeni telefon ekle', icon: Plus, onSelect: () => api.showToast('Eşleştirme sihirbazı açılır') },
  ];

  return (
    <header className="relative flex h-14 shrink-0 items-center gap-3 px-4">
      <div className="relative flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-border/70 bg-flyout-card text-foreground">
        <Smartphone className="size-[17px]" strokeWidth={1.8} />
        <span className={cn('absolute -bottom-[3px] -right-[3px] size-[9px] rounded-full ring-2 ring-flyout', dot, conn === 'connecting' && 'animate-pulse')} />
      </div>

      <div className="min-w-0 flex-1">
        {canSwitch ? (
          <button
            ref={phoneRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu === 'phones'}
            onClick={() => setMenu((m) => (m === 'phones' ? null : 'phones'))}
            className="fly-focus -ml-1 flex max-w-full items-center gap-1 rounded-[5px] px-1 text-[13px] font-semibold leading-5 text-foreground hover:bg-accent/45"
          >
            <span className="truncate">{device.name}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} />
          </button>
        ) : (
          <div className="truncate text-[13px] font-semibold leading-5">{disconnected ? 'Telefon bağlı değil' : device.name}</div>
        )}
        <div
          className={cn('flex min-w-0 items-center gap-1 text-[11px] leading-4', sub.tone === 'warning' ? 'text-warning-text' : 'text-muted-foreground')}
          aria-live="polite"
        >
          {insecure5555 && conn === 'connected' && <ShieldAlert className="size-3 shrink-0" strokeWidth={2.2} />}
          <span className="truncate">{sub.text}</span>
          {insecure5555 && conn === 'connected' && (
            <button
              type="button"
              onClick={api.close5555}
              className="fly-focus ml-1 h-[18px] shrink-0 rounded-[4px] bg-warning/20 px-1.5 text-[10.5px] font-bold text-warning-text hover:bg-warning/30"
            >
              Kapat
            </button>
          )}
        </div>
      </div>

      {conn === 'connected' && <DexButton desktop={mode === 'desktop'} onToggle={() => api.setMode(mode === 'desktop' ? 'window' : 'desktop')} />}

      <div className="relative -ml-1">
        <IconButton
          ref={moreRef}
          label="Diğer"
          aria-haspopup="menu"
          aria-expanded={menu === 'more'}
          active={menu === 'more'}
          onClick={() => setMenu((m) => (m === 'more' ? null : 'more'))}
        >
          <Ellipsis className="size-[18px]" strokeWidth={2} />
        </IconButton>
        <span
          className="pointer-events-none absolute right-[7px] top-[7px] size-1.5 rounded-full bg-[oklch(0.61_0.16_245)] ring-2 ring-flyout"
          aria-hidden="true"
        />
      </div>

      <AnimatePresence>
        {menu === 'more' && (
          <Menu
            key="more"
            label="Diğer"
            items={moreItems}
            onClose={() => setMenu(null)}
            triggerRef={moreRef}
            style={{ top: 48, right: 10 }}
            origin="top right"
          />
        )}
        {menu === 'phones' && (
          <Menu
            key="phones"
            label="Telefon seç"
            items={phoneItems}
            onClose={() => setMenu(null)}
            triggerRef={phoneRef}
            style={{ top: 46, left: 52 }}
            origin="top left"
            width={236}
          />
        )}
      </AnimatePresence>
    </header>
  );
}

/**
 * DeX geçişi — panelin TEK dolgulu düğmesi (birincil eylem). Panel zaten "pencere" deneyiminin kendisi olduğu için ona
 * ayrıca "Pencere modu" demeye gerek yok: tek soru "tam DeX masaüstüne geçeyim mi?". Başlıkta durur, çünkü hangi sekmede
 * olursan ol geçerlidir ve gözün panelde ilk taradığı satır burasıdır. DeX açıkken sakin bir "DeX'ten çık"a döner.
 * Bağlı değilken gizlidir (o an tek iş bağlanmak). Kısayol: Ctrl+D.
 */
function DexButton({ desktop, onToggle }) {
  const hint = desktop
    ? 'DeX masaüstünü kapat · uygulamalar telefonda bekler, OpenDeX tepside kalır (Ctrl+D)'
    : 'Tam DeX masaüstüne geç · açık uygulamalar masaüstüne taşınır (Ctrl+D)';
  return (
    <button
      type="button"
      onClick={onToggle}
      title={hint}
      aria-keyshortcuts="Control+D"
      className={cn(
        'fly-focus inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition-[background-color,transform] duration-150 active:scale-[0.97]',
        desktop
          ? 'text-foreground shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--border)_90%,transparent)] hover:bg-accent/45'
          : 'bg-primary text-primary-foreground hover:bg-primary/90',
      )}
    >
      <LayoutDashboard className="size-[15px]" strokeWidth={2} />
      {desktop ? "DeX'ten çık" : "DeX'e geç"}
    </button>
  );
}
