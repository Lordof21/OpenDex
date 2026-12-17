// One-time onboarding notices: clipboard honesty warning + TR layout
// routing. Honest and simple beats silently losing user data.
// Esc / dış tıklama bilerek KAPATMAZ: kapatmak bildirimi kalıcı olarak "görüldü" sayar, yalnız "Anladım" ile olur.

import { Info } from 'lucide-react';
import { dismissNotice, runNoticeAction } from '../startup/firstRunNotices.js';
import Button from './Button.jsx';
import { Dialog } from './Dialog.jsx';
import { DialogHead, DIALOG_CARD } from './DialogKit.jsx';
import { t } from '../i18n/index.js';

export default function NoticeDialog({ androidId, notice, onDone }) {
  const done = async () => {
    await dismissNotice(androidId, notice.key);
    onDone();
  };

  return (
    <Dialog
      open={Boolean(notice)}
      label={notice?.title}
      position="absolute"
      layer="z-flyoutDialog"
      closeOnBackdrop={false}
      closeOnEscape={false}
      className={`w-96 max-w-none text-foreground ${DIALOG_CARD}`}
    >
      {notice && (
        <>
          <DialogHead icon={Info} title={notice.title} />
          <p className="px-5 text-[12px] leading-relaxed text-muted-foreground">{notice.message}</p>
          <div className="flex justify-end gap-2 px-5 pb-5 pt-4">
            {notice.action && (
              <Button size="lg" variant="secondary" onClick={() => runNoticeAction(notice)}>
                {t('ui.ayari_telefonda_ac')}
              </Button>
            )}
            <Button size="lg" autoFocus onClick={done}>
              {t('ui.anladim')}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
