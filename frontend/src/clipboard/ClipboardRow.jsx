// "Pano": automatic (the last copy on either side is put on the other) or by hand (two buttons; nothing is read otherwise).
// Used by the tray panel's phone tab and by the desktop's quick controls. Hidden when the phone cannot do it.
import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ClipboardList } from 'lucide-react';
import { api } from '../lib/api.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

function useClipboardState() {
  const [state, setState] = useState(null);
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const load = useCallback(() => {
    api.get('/api/clipboard').then(setState).catch(() => setState(null));
  }, []);
  useEffect(() => {
    if (!connected) return undefined;
    load();
    return subscribeToBackendEvents((event) => {
      if (event.type === 'clipboard_synced' || event.type === '__stream_open') load();
    });
  }, [connected, load]);
  return [connected ? state : null, setState];
}

export default function ClipboardRow({ className }) {
  const [state, setState] = useClipboardState();
  const [busy, setBusy] = useState(false);
  if (!state?.supported) return null;

  const setMode = (mode) => api.put('/api/clipboard/mode', { mode }).then(setState)
    .catch((err) => toast(err.message || t('clipboard.failed'), 'error'));
  const move = (path, done) => async () => {
    setBusy(true);
    try {
      await api.post(path);
      toast(t(done), 'success');
    } catch (err) {
      toast(err.message || t('clipboard.failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const synced = state.last && new Date(state.last.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className={cn('flex h-8 shrink-0 items-center gap-2 rounded-md border border-border/70 pl-2.5 pr-1', className)}>
      <ClipboardList className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="text-[11.5px] font-semibold">{t('clipboard.title')}</span>
      <span role="radiogroup" aria-label={t('clipboard.title')} className="flex rounded bg-muted p-0.5">
        {['auto', 'manual'].map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={state.mode === mode}
            onClick={() => setMode(mode)}
            className={cn('cursor-pointer rounded-[3px] px-1.5 text-[10.5px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              state.mode === mode ? 'bg-popover font-semibold text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            {t(mode === 'auto' ? 'clipboard.auto' : 'clipboard.manual')}
          </button>
        ))}
      </span>
      <span className="ml-auto flex min-w-0 items-center gap-0.5">
        {state.mode === 'manual' ? (
          [['/api/clipboard/send', ArrowUpFromLine, 'clipboard.send', 'clipboard.send_tip', 'clipboard.sent'],
            ['/api/clipboard/fetch', ArrowDownToLine, 'clipboard.fetch', 'clipboard.fetch_tip', 'clipboard.fetched']].map(([path, Icon, label, tip, done]) => (
            <button
              key={path}
              type="button"
              disabled={busy}
              aria-label={t(label)}
              data-tooltip={t(tip)}
              data-tooltip-position="bottom"
              data-tooltip-align="end"
              onClick={move(path, done)}
              className="grid size-6 cursor-pointer place-items-center rounded outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Icon className="size-3.5" />
            </button>
          ))
        ) : (
          <span className="truncate pr-1.5 text-[10.5px] text-muted-foreground">
            {synced ? t(state.last.direction === 'to_pc' ? 'clipboard.from_phone' : 'clipboard.from_pc', { time: synced }) : t('clipboard.waiting')}
          </span>
        )}
      </span>
    </div>
  );
}
