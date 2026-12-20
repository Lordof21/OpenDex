// The question before leaving with the password-less 5555 port open (portExitStore.js). Closing is first and focused (the safe
// answer); Esc or a click outside gives up on leaving.
import { useState } from 'react';
import { Lock, LockOpen, ShieldAlert } from 'lucide-react';
import { Dialog } from '../../ui/Dialog.jsx';
import Button from '../../ui/Button.jsx';
import { DialogHead, OptionRow, DIALOG_CARD, DIALOG_PANEL } from '../../ui/DialogKit.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { usePortExitStore } from './portExitStore.js';

export default function PortExitDialog() {
  const dialog = usePortExitStore((s) => s.dialog);
  const answer = usePortExitStore((s) => s.answer);
  return (
    <Dialog
      open={Boolean(dialog)}
      onClose={() => answer(null)}
      label={t('wifisafety.exit_title', { port: dialog?.port ?? 5555 })}
      overlayClassName="p-3 sm:p-4"
      className={cn('flex max-h-full max-w-[400px] flex-col', DIALOG_CARD)}
    >
      {dialog && <Body port={dialog.port} answer={answer} />}
    </Dialog>
  );
}

function Body({ port, answer }) {
  const [remember, setRemember] = useState(false);
  const choose = (close) => answer({ close, remember });
  return (
    <>
      <DialogHead icon={ShieldAlert} title={t('wifisafety.exit_title', { port })} subtitle={t('wifisafety.exit_lead')} onClose={() => answer(null)} />
      <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-4">
        <OptionRow ink autoFocus icon={Lock} title={t('wifisafety.exit_close')} hint={t('wifisafety.exit_close_hint')} onClick={() => choose(true)} />
        <OptionRow icon={LockOpen} title={t('wifisafety.exit_keep')} hint={t('wifisafety.exit_keep_hint')} onClick={() => choose(false)} />

        <label className={cn(DIALOG_PANEL, 'flex cursor-pointer items-start gap-3 p-3 text-[11.5px] leading-snug text-foreground')}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-px size-4 shrink-0 cursor-pointer accent-status-active" />
          <span>
            <span className="block font-semibold">{t('wifisafety.exit_remember')}</span>
            <span className="block text-[10.5px] text-muted-foreground">{t('wifisafety.exit_remember_note')}</span>
          </span>
        </label>

        <Button variant="ghost" size="lg" onClick={() => answer(null)} className="w-full">
          {t('wifisafety.act_cancel_exit')}
        </Button>
      </div>
    </>
  );
}
