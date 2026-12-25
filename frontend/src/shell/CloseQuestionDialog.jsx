// The first X: it does not quit (OpenDeX goes on in the tray, the phone stays connected), which nobody would guess. Asked once;
// the answer is kept unless the box is cleared, and can be changed in Settings › Windows.
import { useState } from 'react';
import { LogOut, PanelBottomClose, X } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import { DialogHead, OptionRow, DIALOG_CARD, DIALOG_PANEL } from '../ui/DialogKit.jsx';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { useCloseAction } from './closeAction.js';

export default function CloseQuestionDialog() {
  const asking = useCloseAction((s) => s.asking);
  const cancel = () => useCloseAction.getState().answer(null);
  return (
    <Dialog open={asking} onClose={cancel} label={t('closing.title')} overlayClassName="p-3 sm:p-4" className={cn('flex max-h-full max-w-[420px] flex-col', DIALOG_CARD)}>
      {asking && <Body cancel={cancel} />}
    </Dialog>
  );
}

function Body({ cancel }) {
  const [remember, setRemember] = useState(true);
  const answer = (action) => useCloseAction.getState().answer(action, remember);
  return (
    <>
      <DialogHead icon={X} title={t('closing.title')} subtitle={t('closing.lead')} onClose={cancel} />
      <div className="flex flex-col gap-2 px-3 pb-4">
        <OptionRow ink autoFocus icon={PanelBottomClose} title={t('closing.tray')} hint={t('closing.tray_hint')} onClick={() => answer('tray')} />
        <OptionRow icon={LogOut} title={t('closing.close')} hint={t('closing.close_hint')} onClick={() => answer('quit')} />
        <label className={cn(DIALOG_PANEL, 'flex cursor-pointer items-center gap-3 p-3 text-[12px] font-semibold text-foreground')}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 shrink-0 cursor-pointer accent-status-active" />
          <span>{t('closing.remember')}<span className="block text-[11px] font-normal text-muted-foreground">{t('closing.remember_note')}</span></span>
        </label>
      </div>
    </>
  );
}
