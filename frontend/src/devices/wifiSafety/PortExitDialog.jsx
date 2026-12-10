// The question before leaving with the password-less 5555 port open (portExitStore.js). Closing is first and focused (the safe
// answer); Esc or a click outside gives up on leaving.
import { useState } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import { Dialog } from '../../ui/Dialog.jsx';
import Button from '../../ui/Button.jsx';
import { t } from '../../i18n/index.js';
import { usePortExitStore } from './portExitStore.js';

const OPTION = 'h-auto w-full items-start justify-start gap-2.5 whitespace-normal py-2.5 text-left';

export default function PortExitDialog() {
  const dialog = usePortExitStore((s) => s.dialog);
  const answer = usePortExitStore((s) => s.answer);
  return (
    <Dialog
      open={Boolean(dialog)}
      onClose={() => answer(null)}
      label={t('wifisafety.exit_title', { port: dialog?.port ?? 5555 })}
      overlayClassName="p-3 sm:p-4"
      className="flex max-h-full max-w-[400px] flex-col overflow-hidden"
    >
      {dialog && <Body port={dialog.port} answer={answer} />}
    </Dialog>
  );
}

function Body({ port, answer }) {
  const [remember, setRemember] = useState(false);
  const choose = (close) => answer({ close, remember });
  return (
    <div className="dex-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <header>
        <h2 className="text-[14px] font-semibold leading-tight text-foreground">{t('wifisafety.exit_title', { port })}</h2>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{t('wifisafety.exit_lead')}</p>
      </header>

      <div className="flex flex-col gap-2">
        <Button autoFocus onClick={() => choose(true)} className={OPTION}>
          <Lock className="mt-0.5 size-3.5" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12px]">{t('wifisafety.exit_close')}</span>
            <span className="block text-[10px] font-normal leading-snug opacity-85">{t('wifisafety.exit_close_hint')}</span>
          </span>
        </Button>
        <Button variant="outline" onClick={() => choose(false)} className={OPTION}>
          <LockOpen className="mt-0.5 size-3.5" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12px]">{t('wifisafety.exit_keep')}</span>
            <span className="block text-[10px] font-normal leading-snug text-muted-foreground">{t('wifisafety.exit_keep_hint')}</span>
          </span>
        </Button>
      </div>

      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-foreground">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-px size-3.5 shrink-0 accent-primary" />
        <span>
          {t('wifisafety.exit_remember')}
          <span className="block text-[10px] text-muted-foreground">{t('wifisafety.exit_remember_note')}</span>
        </span>
      </label>

      <Button variant="ghost" size="sm" onClick={() => answer(null)} className="w-full">
        {t('wifisafety.act_cancel_exit')}
      </Button>
    </div>
  );
}
