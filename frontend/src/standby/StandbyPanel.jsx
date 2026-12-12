// The only page while OpenDeX is off (src-tauri/standby.rs): no backend, no phone, no stores — a Start button.
import { useEffect, useState } from 'react';
import { Play, Power } from 'lucide-react';
import { t } from '../i18n/index.js';
import { invokeShell } from '../lib/tauriShell.js';
import Button from '../ui/Button.jsx';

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
    <div className="flex h-screen w-screen select-none flex-col justify-between gap-3 overflow-hidden bg-popover p-4 text-popover-foreground">
      <div>
        <h1 className="text-[13px] font-semibold">{t('standby.title')}</h1>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{t('standby.desc')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Button autoFocus disabled={starting} onClick={start}>
          <Play className="size-3.5" />
          {starting ? t('standby.starting') : t('standby.start')}
        </Button>
        <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
          <span>{hotkey ? t('standby.hotkey', { key: hotkey }) : ''}</span>
          <button type="button" className="flex items-center gap-1 rounded px-1 py-0.5 hover:text-destructive" onClick={() => invokeShell('standby_exit')}>
            <Power className="size-3" />
            {t('standby.exit')}
          </button>
        </div>
      </div>
    </div>
  );
}
