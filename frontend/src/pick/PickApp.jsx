// The page of the small button beside Windows' own "Open" window (`/?pick=1`, src-tauri/src/file_dialog.rs): "From the phone". Pressed,
// the phone opens its camera and gallery; what is chosen there goes into the window that waits for a file. The shell shows the button
// only after this page has found a phone that can be asked.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, LoaderCircle, Smartphone } from 'lucide-react';
import { api } from '../lib/api.js';
import { ensureApiToken } from '../lib/apiToken.js';
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { connectEventStream, subscribeToBackendEvents } from '../events/eventStream.js';
import { t } from '../i18n/index.js';

/** A file window came to the front; true: another one than before. */
const EVENT = 'opendex://file-dialog';
/** As in file_dialog.rs. */
const WIDTH = 264;
const ROW = 40;
const WAIT_MS = 120_000;
const SAID_MS = 4_000;

const canBeAsked = (status) => status.phones.some((phone) => phone.connected || phone.this_device);

async function setRows(count) {
  if (!inTauri()) return;
  const { getCurrentWindow, LogicalSize } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setSize(new LogicalSize(WIDTH, ROW * count));
}

/** Tells the shell to show the button when there is a phone. */
async function look() {
  const status = await api.get('/api/companion').catch(() => null);
  if (status && canBeAsked(status)) invokeShell('file_dialog_show');
}

export default function PickApp() {
  const [step, setStep] = useState('ready');        // ready, waiting, failed
  const [hasMenu, setHasMenu] = useState(false);
  const asked = useRef(null);                       // the number of the request that the phone is answering
  const timer = useRef(null);

  const go = useCallback((next, forMs) => {
    clearTimeout(timer.current);
    setStep(next);
    if (forMs) timer.current = setTimeout(() => go('ready'), forMs);
    if (next !== 'waiting') asked.current = null;
  }, []);

  const openMenu = useCallback((isOpen) => {
    setHasMenu(isOpen);
    setRows(isOpen ? 3 : 1).catch(logger.swallow('pick', 'pencere boyu'));
  }, []);

  useEffect(() => {
    let alive = true;
    const stopShell = listenShell(EVENT, (isNew) => {
      if (isNew) {
        go('ready');
        openMenu(false);
      }
      look();
    });
    const stopEvents = subscribeToBackendEvents(({ type, payload }) => {
      if (type !== 'phone_pick_result' || payload.pick !== asked.current) return;
      go('ready');
      if (payload.paths.length > 0) invokeShell('file_dialog_fill', { paths: payload.paths });
    });
    (async () => {
      while (alive && !(await ensureApiToken())) await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!alive) return;
      connectEventStream();
      look();
    })();
    return () => {
      alive = false;
      clearTimeout(timer.current);
      stopShell();
      stopEvents();
    };
  }, [go, openMenu]);

  const ask = async () => {
    openMenu(false);
    const wish = await invokeShell('file_dialog_ask');
    if (!wish) return;
    go('waiting', WAIT_MS);
    try {
      asked.current = (await api.post('/api/companion/pick', wish)).pick;
    } catch {
      go('failed', SAID_MS);
    }
  };

  const words = { ready: t('companion.pick'), waiting: t('companion.pick_waiting'), failed: t('companion.pick_failed') };
  const Mark = step === 'waiting' ? LoaderCircle : Smartphone;
  const Arrow = hasMenu ? ChevronUp : ChevronDown;
  const row = 'flex h-10 w-full shrink-0 items-center gap-2.5 px-3 text-left text-[13px] outline-none transition-colors enabled:hover:bg-accent';
  return (
    <div className="flex h-screen w-screen select-none flex-col overflow-hidden bg-card text-foreground">
      <div className="flex">
        <button type="button" disabled={step === 'waiting'} onClick={ask} className={`${row} min-w-0 flex-1 font-semibold`}>
          <Mark className={`size-4 shrink-0 ${step === 'waiting' ? 'animate-spin' : ''}`} strokeWidth={1.9} aria-hidden="true" />
          <span className="truncate" aria-live="polite">{words[step]}</span>
        </button>
        <button
          type="button" aria-label={t('companion.pick_menu')} aria-expanded={hasMenu} onClick={() => openMenu(!hasMenu)}
          className="grid h-10 w-10 shrink-0 place-items-center text-muted-foreground outline-none transition-colors hover:bg-accent"
        >
          <Arrow className="size-4" aria-hidden="true" />
        </button>
      </div>
      {hasMenu && (
        <>
          <button type="button" onClick={() => invokeShell('file_dialog_hide')} className={row}>{t('companion.pick_not_here')}</button>
          <button type="button" onClick={() => invokeShell('set_file_dialog_enabled', { on: false })} className={row}>{t('companion.pick_never')}</button>
        </>
      )}
    </div>
  );
}
