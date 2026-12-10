// "Is everything set up?": the checks, what to do about the ones that failed, and a bug report. Opens once after the first
// connection and from Settings afterwards.
import React, { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { Dialog } from '../ui/Dialog.jsx';
import Button from '../ui/Button.jsx';
import { api } from '../lib/api.js';
import { openExternal } from '../lib/openExternal.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { checkHint, checkTitle, issueUrl, SHOWN_KEY } from './setupModel.js';

export const useSetupStore = create(() => ({ open: false }));
export const openSetup = () => useSetupStore.setState({ open: true });

const ICON = {
  ok: [CircleCheck, 'text-status-active'],
  warn: [CircleAlert, 'text-warning'],
  fail: [CircleX, 'text-destructive'],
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
    <Dialog open={open} onClose={close} label={t('setup.title')} className="flex max-h-full max-w-[460px] flex-col overflow-hidden">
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
    <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <header>
        <h2 className="text-[14px] font-semibold text-foreground">{t('setup.title')}</h2>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{t('setup.lead')}</p>
      </header>

      {!result && !failed && <p role="status" className="text-[11.5px] text-muted-foreground">{t('setup.checking')}</p>}
      {failed && <p role="alert" className="text-[11.5px] text-destructive">{t('setup.unreachable')}</p>}
      {result && (
        <ul className="flex flex-col gap-1 rounded-[12px] border border-border/70 bg-muted/30 p-2">
          {result.checks.map((check) => {
            const [Icon, tone] = ICON[check.state] || ICON.warn;
            const hint = checkHint(check);
            return (
              <li key={check.id} data-state={check.state} className="flex items-start gap-2 px-1 py-1">
                <Icon className={cn('mt-px size-4 shrink-0', tone)} aria-hidden="true" />
                <span className="min-w-0 text-[11.5px] leading-snug">
                  <span className="font-medium text-foreground">{checkTitle(check)}</span>
                  {hint && <span className="block text-muted-foreground">{hint}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <ul className="list-disc pl-4 text-[11px] leading-relaxed text-muted-foreground">
        <li>{t('setup.tip_tray')}</li>
        <li>{t('setup.tip_shortcut')}</li>
        <li>{t('setup.tip_drop')}</li>
      </ul>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => openExternal(issueUrl(result || {}))}>{t('setup.report')}</Button>
        <Button variant="outline" size="sm" onClick={run} startIcon={<RefreshCw className="size-3.5" />}>{t('setup.again')}</Button>
        <Button size="sm" autoFocus onClick={close}>{t('setup.done')}</Button>
      </div>
      <p className="text-right text-[10px] text-muted-foreground">{t('setup.report_note')}</p>
    </div>
  );
}
