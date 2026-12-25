// The only page while OpenDeX is closed (src-tauri/standby.rs): no backend and no stores. Which phone it waits for, whether that one is
// there, and a Start button.
import { useEffect, useState } from 'react';
import { Cable, Play, Power, Wifi } from 'lucide-react';
import { t } from '../i18n/index.js';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { InkBadge } from '../ui/DialogKit.jsx';

const PHONE_EVENT = 'opendex://standby-phone';   // src-tauri/arrival.rs

/** `phone`: { name, usb, wifi } or null when there is nobody to wait for. */
export function phoneLine(phone) {
  if (!phone?.name) return t('standby.desc');
  if (phone.usb) return t('standby.usb', { name: phone.name });
  return t(phone.wifi ? 'standby.wifi' : 'standby.waiting', { name: phone.name });
}

export default function StandbyPanel() {
  const [hotkey, setHotkey] = useState(null);
  const [phone, setPhone] = useState(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const stop = listenShell(PHONE_EVENT, setPhone);
    invokeShell('standby_phone').then(setPhone);
    invokeShell('standby_hotkey').then(setHotkey);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') invokeShell('standby_close_panel');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      stop();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const start = () => {
    setStarting(true);
    invokeShell('standby_wake');
  };

  const icon = phone?.usb ? Cable : phone?.wifi ? Wifi : Power;
  return (
    <div className="flex h-screen w-screen select-none flex-col justify-between gap-3 overflow-hidden bg-popover p-3 text-popover-foreground">
      <div className="flex items-center gap-3 px-1 pt-1">
        <InkBadge icon={icon} />
        <div className="min-w-0">
          <h1 className="text-[13px] font-semibold leading-[17px] tracking-[-0.01em]">{t('standby.title')}</h1>
          <p className="truncate text-[11px] leading-snug text-muted-foreground" aria-live="polite">{phoneLine(phone)}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {/* The one thing to do here: a primary row, a pill with its disc. */}
        <button
          type="button"
          autoFocus
          disabled={starting}
          onClick={start}
          className="flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-full bg-primary p-[3px] pr-4 text-left text-primary-foreground shadow-sm outline-none transition-[background-color,transform] hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] disabled:cursor-default disabled:opacity-70"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-foreground/15" aria-hidden="true">
            <Play className="size-[18px]" strokeWidth={1.9} />
          </span>
          <span className="flex-1 text-[12.5px] font-semibold">{starting ? t('standby.starting') : t('standby.start')}</span>
        </button>
        <p className="h-4 px-1 text-[11px] leading-4 text-muted-foreground">{hotkey ? t('standby.hotkey', { key: hotkey }) : ''}</p>
      </div>
    </div>
  );
}
