// "Yeni sürüm hazır — tekrar hatırlatılsın mı?" OpenDeX bir denetimde (internet varken) yeni sürüm bulunca bir kez sorar; hiçbir şey
// indirmez/kurmaz. Üç yol:
//   Hatırlat    — pencere kapanır, bir sonraki açılışta yine sorulur (Esc de budur: güvenli varsayılan, hiçbir şey kaybolmaz)
//   Hatırlatma  — bu sürüm atlanır, bir daha sorulmaz (daha yenisi çıkarsa yine sorulur; Güncellemeler'den geri alınır)
//   Ayrıntılar  — Güncellemeler açılır (notlar, sürüm sayfası); pencere kapanır, hatırlatma sürer
import React from 'react';
import { ArrowUpCircle, ShieldAlert } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import Button from '../ui/Button.jsx';
import { DialogHead, DIALOG_CARD } from '../ui/DialogKit.jsx';
import { useSetupStore } from '../setup/setupModel.js';
import { useUpdatesStore } from './updatesStore.js';
import { t } from '../i18n/index.js';

export default function UpdateAvailableDialog() {
  const firstSession = useSetupStore((s) => s.firstSession);   // the first evening is for the phone, not for a new version
  const pending = useUpdatesStore((s) => s.announced);
  const announced = firstSession ? null : pending;
  const current = useUpdatesStore((s) => s.snap?.current);
  const { remindLater, skipAnnounced, openDetails } = useUpdatesStore.getState();
  const title = announced
    ? t(announced.security ? 'updates.dialog_title_security' : 'updates.dialog_title', { version: announced.version })
    : '';
  return (
    <Dialog
      open={Boolean(announced)}
      onClose={remindLater}
      label={title}
      position="absolute"
      layer="z-flyoutDialog"
      closeOnBackdrop={false}
      className={`w-[26rem] max-w-none text-foreground ${DIALOG_CARD}`}
    >
      {announced && (
        <>
          <DialogHead icon={announced.security ? ShieldAlert : ArrowUpCircle} title={<span data-testid="update-dialog-title">{title}</span>} />
          <div className="space-y-2 px-5 text-[12px] leading-relaxed text-muted-foreground">
            <p>{t('updates.dialog_body', { current: current ?? '' })}</p>
            <p>{t('updates.dialog_hint')}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2 px-5 pb-5 pt-4">
            <Button size="lg" variant="ghost" onClick={openDetails}>{t('updates.dialog_details')}</Button>
            <Button size="lg" variant="secondary" onClick={skipAnnounced}>{t('updates.dialog_skip')}</Button>
            <Button size="lg" onClick={remindLater}>{t('updates.dialog_remind')}</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
