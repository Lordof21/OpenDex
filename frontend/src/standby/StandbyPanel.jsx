// The only page while OpenDeX is off (src-tauri/standby.rs): no backend, no phone, no stores — a Start button.
import { useEffect, useState } from 'react';
import { Play, Power } from 'lucide-react';
import { t } from '../i18n/index.js';
import { invokeShell } from '../lib/tauriShell.js';
import { InkBadge } from '../ui/DialogKit.jsx';

export default function StandbyPanel() {
  const [hotkey, setHotkey] = useState(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    invokeShell('standby_hotkey').then(setHotkey);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') invokeShell('standby_close_panel');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const start = () => {
    setStarting(true);
    invokeShell('standby_wake');
  };

  return (
    <div className="flex h-screen w-screen select-none flex-col justify-between gap-3 overflow-hidden bg-popover p-3 text-popover-foreground">
      <div className="flex items-center gap-3 px-1 pt-1">
        <InkBadge icon={Power} />
        <div className="min-w-0">
          <h1 className="text-[13px] font-semibold leading-[17px] tracking-[-0.01em]">{t('standby.title')}</h1>
          <p className="text-[11px] leading-snug text-muted-foreground">{t('standby.desc')}</p>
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
        <div className="flex items-center justify-between gap-2 px-1 text-[10.5px] text-muted-foreground">
          <span>{hotkey ? t('standby.hotkey', { key: hotkey }) : ''}</span>
          <button type="button" className="flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 outline-none transition-colors hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring" onClick={() => invokeShell('standby_exit')}>
            <Power className="size-3" />
            {t('standby.exit')}
          </button>
        </div>
      </div>
    </div>
  );
}
