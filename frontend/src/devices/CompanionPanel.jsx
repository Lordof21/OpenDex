// OpenDeX's own phone app on the desktop: an offer, one line, or the panel that installs, updates and pairs it. All three sit in
// the lower left corner over the desktop: nothing behind them is locked and none of them takes the keyboard.
import React, { useEffect, useId } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Smartphone } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { DialogHead, InkBadge } from '../ui/DialogKit.jsx';
import { modalCardVariants } from '../ui/motion.js';
import { Z_INDEX } from '../ui/zIndex.js';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { cn } from '../lib/utils.js';
import { openOpenDexSettings } from '../settings/SettingsPanel.jsx';
import { useSetupStore } from '../setup/setupModel.js';
import { useUpdatesStore } from '../updates/updatesStore.js';
import { TOAST_EVENT } from '../winToasts/useWindowsToasts.js';
import { t } from '../i18n/index.js';
import { stepView, why } from './companionModel.js';
import { TOAST_ID, useCompanionStore } from './companionStore.js';

const openLog = () => openOpenDexSettings({ section: 'advanced', item: 'logs' });

export default function CompanionSurface() {
  const status = useCompanionStore((s) => s.status);
  const panel = useCompanionStore((s) => s.panel);
  // What `surface()` depends on beside the status: drawn anew when the update notice or the first evening ends.
  useCompanionStore((s) => s.quiet);
  useUpdatesStore((s) => s.announced);
  useSetupStore((s) => s.firstSession);

  // The Windows notification that stands in for the panel while OpenDeX is in the tray.
  useEffect(() => listenShell(TOAST_EVENT, async ({ id, action } = {}) => {
    if (id !== TOAST_ID || action === 'dismissed') return;
    await invokeShell('show_desktop');
    await invokeShell('bring_to_front', { label: 'main' });
    useCompanionStore.getState().show();
  }), []);

  if (!status) return null;
  const surface = panel === 'closed' ? useCompanionStore.getState().surface() : null;
  return (
    <AnimatePresence>
      {panel === 'open' && <Panel key="panel" status={status} />}
      {panel === 'minimised' && <Minimised key="minimised" status={status} />}
      {surface === 'card' && <Card key="card" />}
      {surface === 'row' && <Row key="row" foreign={status.state === 'foreign'} />}
    </AnimatePresence>
  );
}

function Corner({ className, children, ...props }) {
  return (
    <motion.section
      variants={modalCardVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      style={{ zIndex: Z_INDEX.toast }}
      className={cn('fixed bottom-[62px] left-3 max-w-[calc(100vw-24px)] border border-border/70 bg-popover text-popover-foreground shadow-lg', className)}
      {...props}
    >
      {children}
    </motion.section>
  );
}

function Card() {
  const { start, answer } = useCompanionStore.getState();
  return (
    <Corner aria-label={t('companion.name')} data-testid="companion-card" className="w-[380px] rounded-[24px] p-5">
      <div className="flex items-start gap-3">
        <InkBadge icon={Smartphone} />
        <div className="min-w-0 flex-1 space-y-1.5 text-[12px] leading-relaxed text-muted-foreground">
          <h2 className="text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground">{t('companion.card_title')}</h2>
          <p>{t('companion.card_body')}</p>
          <p>{t('companion.card_facts')}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => answer('card_no')}>{t('companion.not_now')}</Button>
        <Button onClick={start}>{t('companion.install_and_allow')}</Button>
      </div>
    </Corner>
  );
}

function Row({ foreign }) {
  const { start, show, close } = useCompanionStore.getState();
  return (
    <Corner role="status" data-testid="companion-row" className="flex items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5">
      <p className="min-w-0 text-[12px] font-medium">{foreign ? t('companion.foreign') : t('companion.new_ready')}</p>
      <Button size="sm" variant="ghost" onClick={close}>{t('companion.later')}</Button>
      <Button size="sm" onClick={foreign ? show : start}>{foreign ? t('companion.look') : t('companion.update')}</Button>
    </Corner>
  );
}

function Minimised({ status }) {
  const { title, percent } = stepView(status);
  return (
    <Corner data-testid="companion-minimised" className="rounded-full p-1">
      <Button size="sm" variant="ghost" startIcon={<Smartphone className="size-3.5" />} onClick={useCompanionStore.getState().show}>
        {title}{percent !== undefined && ` ${percent}%`}
      </Button>
      <Announcement title={title} percent={percent} />
    </Corner>
  );
}

function Panel({ status }) {
  const busy = useCompanionStore((s) => s.busy);
  const problem = useCompanionStore((s) => s.problem);
  const titleId = useId();
  const store = useCompanionStore.getState();
  const { title, body, detail, percent, sketch, buttons } = stepView(status);
  const acts = { start: store.start, close: store.close, opendex: store.opendex, log: openLog };
  // Esc belongs to the panel only while the keyboard is in it: it never took it, so it may be meant for an app.
  const onKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    store.close();
  };
  return (
    <Corner aria-labelledby={titleId} onKeyDown={onKeyDown} data-testid="companion-panel" className="w-[26rem] rounded-[24px]">
      <DialogHead icon={Smartphone} titleId={titleId} title={title} onClose={store.close} />
      <div className="space-y-3 px-5 text-[12px] leading-relaxed text-muted-foreground">
        {body && <p>{body}</p>}
        {sketch && <PhoneSketch part={sketch} />}
        {percent !== undefined && (
          <div role="progressbar" aria-label={title} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
        )}
        {detail && <p className="select-text break-all font-mono text-[11px]">{detail}</p>}
        {problem && <p role="alert" className="text-destructive">{why(problem)}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 px-5 pb-5 pt-4">
        {!status.job && <Button size="xs" variant="link" className="mr-auto px-0" onClick={store.never}>{t('companion.never')}</Button>}
        {[...buttons].reverse().map(({ act, label, main }) => (
          <Button key={act} variant={main ? 'default' : 'ghost'} loading={act === 'start' && busy} onClick={acts[act]}>{label}</Button>
        ))}
      </div>
      <Announcement title={title} percent={percent} />
    </Corner>
  );
}

/** For a screen reader: the step, and the copying in quarters. */
const Announcement = ({ title, percent }) => (
  <p aria-live="polite" className="sr-only">{title}{percent !== undefined && ` ${Math.floor(percent / 25) * 25}%`}</p>
);

/** Where to look on the phone. Drawn, not photographed: the wording and the place are the phone's, the rest is only a hint. */
function PhoneSketch({ part }) {
  const label = part === 'switch' ? t('companion.sketch_switch') : t('companion.sketch_button');
  return (
    <svg viewBox="0 0 320 84" role="img" aria-label={label} className="w-full text-foreground">
      <rect x="0.5" y="0.5" width="319" height="83" rx="16" className="fill-muted stroke-border" />
      <rect x="16" y="14" width="120" height="6" rx="3" className="fill-foreground/15" />
      {part === 'switch' ? (
        <>
          <text x="16" y="55" className="fill-foreground text-[13px] font-semibold">{label}</text>
          <rect x="262" y="38" width="42" height="24" rx="12" className="fill-primary" />
          <circle cx="292" cy="50" r="9" className="fill-primary-foreground" />
        </>
      ) : (
        <>
          <rect x="16" y="36" width="138" height="32" rx="16" className="fill-foreground/10" />
          <rect x="166" y="36" width="138" height="32" rx="16" className="fill-primary" />
          <text x="235" y="57" textAnchor="middle" className="fill-primary-foreground text-[13px] font-semibold">{label}</text>
        </>
      )}
    </svg>
  );
}
