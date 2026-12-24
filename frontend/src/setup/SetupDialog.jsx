// The one screen after the first connection: is everything set up, what to know about this phone, and on to the first app. Only
// what is wrong takes room; a healthy phone gets one line. From Settings it is the same screen ("is everything set up?"), and a
// phone this computer has not seen brings its notes here (firstRunNotices.js) instead of a dialog of their own.
import React, { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, ClipboardList, Keyboard, ListChecks, RefreshCw, Wifi } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import Button from '../ui/Button.jsx';
import { DialogHead, OptionRow, DIALOG_CARD, DIALOG_PANEL } from '../ui/DialogKit.jsx';
import { api } from '../lib/api.js';
import { openExternal } from '../lib/openExternal.js';
import { useSystemStore } from '../state/systemStore.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { checkPendingNotices, dismissNotice, runNoticeAction } from '../startup/firstRunNotices.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { checkHint, checkTitle, issueUrl, SHOWN_KEY, useSetupStore } from './setupModel.js';

export const openSetup = () => useSetupStore.setState({ open: true });

// A check's state is a round disc, as everywhere else: soft tint of the state's own colour, the icon inside.
const ICON = {
  ok: [CircleCheck, 'bg-status-active/12 text-status-active'],
  warn: [CircleAlert, 'bg-warning/12 text-warning'],
  fail: [CircleX, 'bg-destructive/12 text-destructive'],
};
const NOTICE_ICON = { clipboard_warning: ClipboardList, keyboard_layout: Keyboard };

const seenBefore = () => {
  try { return Boolean(window.localStorage.getItem(SHOWN_KEY)); } catch { return true; }
};

/** Opens by itself the first time a phone connects on this computer, and for a phone whose notes have not been read. */
function useFirstRun() {
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const androidId = useSystemStore((s) => s.deviceIdentity?.android_id);
  useEffect(() => {
    if (!seenBefore()) useSetupStore.setState({ firstSession: true });
  }, []);
  useEffect(() => {
    if (!connected || seenBefore()) return;
    try { window.localStorage.setItem(SHOWN_KEY, '1'); } catch { /* asked again next time */ }
    openSetup();
  }, [connected]);
  useEffect(() => {
    if (!androidId) return undefined;
    let stale = false;
    checkPendingNotices(androidId).then((notices) => {
      if (!stale && notices.length) useSetupStore.setState({ open: true, notices });
    });
    return () => { stale = true; };
  }, [androidId]);
}

export default function SetupDialog() {
  const open = useSetupStore((s) => s.open);
  useFirstRun();
  // Closing it, however, is having read the notes: they were on this very screen.
  const close = useCallback(() => {
    const androidId = useSystemStore.getState().deviceIdentity?.android_id;
    const { notices } = useSetupStore.getState();
    useSetupStore.setState({ open: false, notices: [] });
    // One after the other: each adds itself to the same list of read notes.
    if (androidId) (async () => { for (const notice of notices) await dismissNotice(androidId, notice.key); })();
  }, []);
  return (
    <Dialog open={open} onClose={close} label={t('setup.title')} className={cn('flex max-h-full max-w-[460px] flex-col', DIALOG_CARD)}>
      {open && <Body close={close} />}
    </Dialog>
  );
}

function Row({ icon: Icon, tone, title, hint, action, state }) {
  return (
    <li data-state={state} className={cn(DIALOG_PANEL, 'flex items-center gap-3 p-2')}>
      <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-full', tone)}>
        <Icon className="size-[18px]" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1 text-[11.5px] leading-snug">
        <span className="block text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">{title}</span>
        {hint && <span className="block text-muted-foreground">{hint}</span>}
      </span>
      {action}
    </li>
  );
}

const CheckRow = ({ check }) => {
  const [icon, tone] = ICON[check.state] || ICON.warn;
  return <Row icon={icon} tone={tone} state={check.state} title={checkTitle(check)} hint={checkHint(check)} />;
};

function Body({ close }) {
  const notices = useSetupStore((s) => s.notices);
  const firstSession = useSetupStore((s) => s.firstSession);
  const onCable = useSystemStore((s) => s.connectionState === 'connected' && s.deviceIdentity?.transport === 'usb');
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const run = useCallback(() => {
    setResult(null);
    setFailed(false);
    api.get('/api/diagnostics/checks', { timeoutMs: 20_000 }).then(setResult).catch(() => setFailed(true));
  }, []);
  useEffect(run, [run]);

  const problems = result?.checks.filter((check) => check.state !== 'ok') ?? [];
  const firstApp = () => {
    close();
    useSystemStore.getState().setLaunchpadOpen(true);
  };
  const goWireless = () => {
    close();
    useDeviceHubStore.getState().openConnectDialog('add', 'qr');
  };

  return (
    <>
      <DialogHead icon={ListChecks} title={t('setup.title')} subtitle={t('setup.lead')} onClose={close} />
      <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4">
        {!result && !failed && <p role="status" className="px-2 text-[11.5px] text-muted-foreground">{t('setup.checking')}</p>}
        {failed && <p role="alert" className="px-2 text-[11.5px] text-destructive">{t('setup.unreachable')}</p>}
        <ul className="flex flex-col gap-1.5">
          {result && !problems.length && <Row icon={CircleCheck} tone={ICON.ok[1]} state="ok" title={t('setup.all_good')} />}
          {problems.map((check) => <CheckRow key={check.id} check={check} />)}
          {notices.map((notice) => (
            <Row
              key={notice.key}
              icon={NOTICE_ICON[notice.key] || CircleAlert}
              tone="bg-muted text-foreground"
              title={notice.title}
              hint={notice.message}
              action={notice.action && (
                <Button variant="outline" size="sm" onClick={() => runNoticeAction(notice).catch(() => {})}>{t('ui.ayari_telefonda_ac')}</Button>
              )}
            />
          ))}
        </ul>
        {firstSession && onCable && <OptionRow icon={Wifi} title={t('setup.wireless')} hint={t('setup.wireless_hint')} onClick={goWireless} />}

        <div className="flex flex-wrap items-center justify-end gap-2 px-2">
          {!firstSession && <Button variant="outline" size="lg" onClick={run} startIcon={<RefreshCw className="size-3.5" />}>{t('setup.again')}</Button>}
          {(problems.length > 0 || failed || !firstSession) && (
            <Button variant="ghost" size="lg" title={t('setup.report_note')} onClick={() => openExternal(issueUrl(result || {}))}>{t('setup.report')}</Button>
          )}
          {firstSession
            ? <Button size="lg" autoFocus onClick={firstApp}>{t('setup.first_app')}</Button>
            : <Button size="lg" autoFocus onClick={close}>{t('setup.done')}</Button>}
        </div>
        {result && (
          <details className="px-2 text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none font-semibold">{t('settings.ayrintilar')}</summary>
            <ul className="mt-2 flex flex-col gap-1.5">{result.checks.map((check) => <CheckRow key={check.id} check={check} />)}</ul>
          </details>
        )}
      </div>
    </>
  );
}
