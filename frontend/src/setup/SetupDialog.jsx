// "Is everything set up?": the checks, what to do about the ones that failed, and a bug report. Opens once after the first
// connection and from Settings afterwards.
import React, { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, ListChecks, RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { Dialog } from '../ui/Dialog.jsx';
import Button from '../ui/Button.jsx';
import { DialogHead, DIALOG_CARD, DIALOG_PANEL } from '../ui/DialogKit.jsx';
import { api } from '../lib/api.js';
import { openExternal } from '../lib/openExternal.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { checkHint, checkTitle, issueUrl, SHOWN_KEY } from './setupModel.js';

export const useSetupStore = create(() => ({ open: false }));
export const openSetup = () => useSetupStore.setState({ open: true });

// A check's state is a round disc, as everywhere else: soft tint of the state's own colour, the icon inside.
const ICON = {
  ok: [CircleCheck, 'bg-status-active/12 text-status-active'],
  warn: [CircleAlert, 'bg-warning/12 text-warning'],
  fail: [CircleX, 'bg-destructive/12 text-destructive'],
};

/** Opens the dialog by itself the first time a phone connects on this PC. */
function useFirstRun() {
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  useEffect(() => {
    if (!connected) return;
    try {
      if (window.localStorage.getItem(SHOWN_KEY)) return;
      window.localStorage.setItem(SHOWN_KEY, '1');
    } catch {
      return;
    }
    openSetup();
  }, [connected]);
}

export default function SetupDialog() {
  const open = useSetupStore((s) => s.open);
  useFirstRun();
  const close = useCallback(() => useSetupStore.setState({ open: false }), []);
  return (
    <Dialog open={open} onClose={close} label={t('setup.title')} className={cn('flex max-h-full max-w-[460px] flex-col', DIALOG_CARD)}>
      {open && <Body close={close} />}
    </Dialog>
  );
}

function Body({ close }) {
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const run = useCallback(() => {
    setResult(null);
    setFailed(false);
    api.get('/api/diagnostics/checks', { timeoutMs: 20_000 }).then(setResult).catch(() => setFailed(true));
  }, []);
  useEffect(run, [run]);

  return (
    <>
      <DialogHead icon={ListChecks} title={t('setup.title')} subtitle={t('setup.lead')} onClose={close} />
      <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4">
        {!result && !failed && <p role="status" className="px-2 text-[11.5px] text-muted-foreground">{t('setup.checking')}</p>}
        {failed && <p role="alert" className="px-2 text-[11.5px] text-destructive">{t('setup.unreachable')}</p>}
        {result && (
          <ul className="flex flex-col gap-1.5">
            {result.checks.map((check) => {
              const [Icon, tone] = ICON[check.state] || ICON.warn;
              const hint = checkHint(check);
              return (
                <li key={check.id} data-state={check.state} className={cn(DIALOG_PANEL, 'flex items-center gap-3 p-2')}>
                  <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-full', tone)}>
                    <Icon className="size-[18px]" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 text-[11.5px] leading-snug">
                    <span className="block text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">{checkTitle(check)}</span>
                    {hint && <span className="block text-muted-foreground">{hint}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <ul className="list-disc space-y-0.5 pl-9 pr-2 text-[11px] leading-relaxed text-muted-foreground">
          <li>{t('setup.tip_tray')}</li>
          <li>{t('setup.tip_shortcut')}</li>
          <li>{t('setup.tip_drop')}</li>
        </ul>

        <div className="flex flex-wrap items-center justify-end gap-2 px-2">
          <Button variant="ghost" size="lg" onClick={() => openExternal(issueUrl(result || {}))}>{t('setup.report')}</Button>
          <Button variant="outline" size="lg" onClick={run} startIcon={<RefreshCw className="size-3.5" />}>{t('setup.again')}</Button>
          <Button size="lg" autoFocus onClick={close}>{t('setup.done')}</Button>
        </div>
        <p className="px-2 text-right text-[10.5px] text-muted-foreground">{t('setup.report_note')}</p>
      </div>
    </>
  );
}
