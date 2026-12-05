// Sahte Windows 11 görev çubuğu. OpenDeX'e ait olan iki şey burada gösterilir:
//  1) Telefon uygulamaları görev çubuğunda KENDİ simgeleriyle durur ve sabitlenebilir (rapor §5.7, §5.11).
//  2) Saatin yanındaki OpenDeX tepsi ikonu paneli açar/kapatır; sağ tık kısa menü verir.
import { AnimatePresence } from 'framer-motion';
import { BatteryMedium, ChevronUp, Folder, Globe, LayoutDashboard, Pin, PinOff, Power, Search, Settings2, Volume2, Wifi, X } from 'lucide-react';
import { forwardRef, useEffect, useState } from 'react';
import { cn } from '../lib/cn.js';
import { appByPkg, PHONE_SCREEN } from '../mock/apps.js';
import { OpenDexMark, WindowsLogo } from '../flyout/icons.jsx';
import { useFly } from '../flyout/store.js';
import { AppGlyph } from '../flyout/ui/AppGlyph.jsx';
import { WinMenu } from './WinMenu.jsx';

export const Taskbar = forwardRef(function Taskbar(_, trayRef) {
  const quit = useFly((s) => s.quit);
  const conn = useFly((s) => s.conn);
  const open = useFly((s) => s.open);
  const windows = useFly((s) => s.windows);
  const focusedId = useFly((s) => s.focusedId);
  const pins = useFly((s) => s.taskbarPins);
  const pending = useFly((s) => s.pending);
  const mode = useFly((s) => s.mode);
  const api = useFly.getState();
  const [menu, setMenu] = useState(null);

  const desktop = mode === 'desktop' && conn === 'connected';
  const pcWindows = desktop ? [] : windows.filter((w) => w.location === 'pc');
  const extra = pcWindows.filter((w) => !pins.includes(w.pkg)).map((w) => w.pkg);
  const phoneButtons = [...pins, ...extra];

  const dot = conn === 'connected' ? 'bg-[#3da35d]' : conn === 'disconnected' ? 'bg-[#8a8a8a]' : 'bg-[#e0a12a]';

  const phoneMenu = (pkg, x) => {
    const win = windows.find((w) => w.pkg === pkg);
    const name = (appByPkg(pkg) ?? PHONE_SCREEN).name;
    setMenu({
      x,
      items: [
        { id: 'open', label: name, bold: true, icon: null, onSelect: () => api.launchFromTaskbar(pkg) },
        { separator: true },
        ...(pins.includes(pkg)
          ? [{ id: 'unpin', label: 'Görev çubuğundan kaldır', icon: PinOff, onSelect: () => api.toggleTaskbarPin(pkg) }]
          : [{ id: 'pin', label: 'Görev çubuğuna sabitle', icon: Pin, onSelect: () => api.toggleTaskbarPin(pkg) }]),
        ...(win && win.location === 'pc' ? [{ id: 'close', label: 'Pencereyi kapat', icon: X, onSelect: () => api.closeWindow(win.id) }] : []),
      ],
    });
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-[50] flex h-12 items-center border-t border-[var(--win-taskbar-border)] bg-[var(--win-taskbar)] px-2 font-win text-[var(--win-fg)] backdrop-blur-2xl backdrop-saturate-150"
      role="toolbar"
      aria-label="Görev çubuğu"
    >
      <div className="flex-1" />
      <div className="flex items-center gap-1">
        <TbButton label="Başlat">
          <WindowsLogo className="size-[22px]" />
        </TbButton>
        <TbButton label="Ara">
          <Search className="size-5" strokeWidth={1.8} />
        </TbButton>
        <TbButton label="Dosya Gezgini">
          <Folder className="size-[22px] fill-[#ffc83d] text-[#e0a12a]" strokeWidth={1.4} />
        </TbButton>
        <TbButton label="Tarayıcı">
          <span className="flex size-[22px] items-center justify-center rounded-full bg-gradient-to-br from-[#36c6f0] to-[#0b63c6]">
            <Globe className="size-[15px] text-white" strokeWidth={2} />
          </span>
        </TbButton>

        {desktop && (
          <TbButton label="OpenDeX — Masaüstü" running focused>
            <span className="flex size-6 items-center justify-center rounded-[6px] bg-[#282019] text-[#fbfaf8]">
              <LayoutDashboard className="size-[15px]" strokeWidth={1.9} />
            </span>
          </TbButton>
        )}

        {phoneButtons.map((pkg) => {
          const win = pcWindows.find((w) => w.pkg === pkg);
          const name = (appByPkg(pkg) ?? PHONE_SCREEN).name;
          const isPending = pending.includes(pkg);
          return (
            <TbButton
              key={pkg}
              label={`${name} — telefon uygulaması (OpenDeX)${isPending ? ' · bağlanınca açılacak' : ''}`}
              running={Boolean(win)}
              focused={Boolean(win && !win.minimized && focusedId === win.id)}
              onClick={() => api.launchFromTaskbar(pkg)}
              onContextMenu={(e) => {
                e.preventDefault();
                phoneMenu(pkg, e.clientX);
              }}
              data-keeps-flyout={conn === 'connected' ? undefined : ''}
            >
              <AppGlyph pkg={pkg} size={24} />
              {isPending && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[#e0a12a] ring-2 ring-[var(--win-taskbar)]" />}
            </TbButton>
          );
        })}
      </div>
      <div className="flex flex-1 items-center justify-end gap-0.5">
        <TrayBtn label="Gizli simgeleri göster">
          <ChevronUp className="size-4" strokeWidth={1.8} />
        </TrayBtn>
        {!quit && (
          <TrayBtn
            ref={trayRef}
            label="OpenDeX — hızlı panel"
            pressed={open}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => api.toggleFlyout('tray')}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({
                x: e.clientX,
                items: [
                  { id: 'open', label: 'Hızlı paneli aç', bold: true, onSelect: () => api.openFlyout('tray') },
                  {
                    id: 'mode',
                    label: mode === 'desktop' ? 'Pencere moduna geç' : 'Masaüstü moduna geç',
                    icon: LayoutDashboard,
                    onSelect: () => api.setMode(mode === 'desktop' ? 'window' : 'desktop'),
                  },
                  { id: 'settings', label: 'Ayarlar', icon: Settings2, onSelect: () => api.openFlyout('tray') },
                  { separator: true },
                  { id: 'quit', label: "OpenDeX'ten çık", icon: Power, onSelect: api.quitApp },
                ],
              });
            }}
          >
            <span className="relative">
              <OpenDexMark className="size-[18px]" />
              <span className={cn('absolute -bottom-0.5 -right-0.5 size-[7px] rounded-full ring-[1.5px] ring-[var(--win-taskbar)]', dot)} />
            </span>
          </TrayBtn>
        )}
        <TrayBtn label="Ağ, ses, pil" wide>
          <Wifi className="size-4" strokeWidth={1.8} />
          <Volume2 className="size-4" strokeWidth={1.8} />
          <BatteryMedium className="size-[18px]" strokeWidth={1.6} />
        </TrayBtn>
        <Clock />
        <span className="ml-1 h-8 w-[5px] border-l border-black/10 dark:border-white/10" aria-hidden="true" />
      </div>
      <AnimatePresence>{menu && <WinMenu key="m" x={menu.x} items={menu.items} onClose={() => setMenu(null)} />}</AnimatePresence>
    </div>
  );
});

const TbButton = forwardRef(function TbButton({ label, running, focused, children, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      className={cn(
        'relative flex size-10 items-center justify-center rounded-[4px] outline-none transition-colors duration-100 hover:bg-[var(--win-hover)] active:bg-[var(--win-press)] focus-visible:ring-2 focus-visible:ring-[#005fb8] dark:focus-visible:ring-[#60cdff]',
        focused && 'bg-[var(--win-hover)]',
        className,
      )}
      {...rest}
    >
      {children}
      {running && (
        <span
          className={cn(
            'absolute bottom-[2px] left-1/2 h-[3px] -translate-x-1/2 rounded-full transition-all duration-200',
            focused ? 'w-4 bg-[#005fb8] dark:bg-[#60cdff]' : 'w-1.5 bg-[#8a8a8a]',
          )}
        />
      )}
    </button>
  );
});

const TrayBtn = forwardRef(function TrayBtn({ label, pressed, wide, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      className={cn(
        'flex h-10 items-center justify-center gap-2 rounded-[4px] outline-none transition-colors duration-100 hover:bg-[var(--win-hover)] active:bg-[var(--win-press)] focus-visible:ring-2 focus-visible:ring-[#005fb8] dark:focus-visible:ring-[#60cdff]',
        wide ? 'px-2.5' : 'w-8',
        pressed && 'bg-[var(--win-press)]',
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  const time = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return (
    <div className="flex h-10 flex-col items-end justify-center rounded-[4px] px-2 text-right text-[12px] leading-[16px] hover:bg-[var(--win-hover)]">
      <span>{time}</span>
      <span>{date}</span>
    </div>
  );
}
