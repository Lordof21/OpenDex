// "Yeni sürüm hazır — tekrar hatırlatılsın mı?" OpenDeX bir denetimde (internet varken) yeni sürüm bulunca bir kez sorar; hiçbir şey
// indirmez/kurmaz. Üç yol:
//   Hatırlat    — pencere kapanır, bir sonraki açılışta yine sorulur (Esc de budur: güvenli varsayılan, hiçbir şey kaybolmaz)
//   Hatırlatma  — bu sürüm atlanır, bir daha sorulmaz (daha yenisi çıkarsa yine sorulur; Güncellemeler'den geri alınır)
//   Ayrıntılar  — Güncellemeler açılır (notlar, sürüm sayfası); pencere kapanır, hatırlatma sürer
import React from 'react';
import { Dialog } from '../ui/Dialog.jsx';
import Button from '../ui/Button.jsx';
import { useUpdatesStore } from './updatesStore.js';
import { t } from '../i18n/index.js';

export default function UpdateAvailableDialog() {
  const announced = useUpdatesStore((s) => s.announced);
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
      className="w-[26rem] max-w-none p-5 text-foreground"
    >
      {announced && (
        <>
          <h3 className="text-sm font-semibold text-foreground" data-testid="update-dialog-title">{title}</h3>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('updates.dialog_body', { current: current ?? '' })}</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('updates.dialog_hint')}</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={openDetails}>{t('updates.dialog_details')}</Button>
            <Button size="sm" variant="secondary" onClick={skipAnnounced}>{t('updates.dialog_skip')}</Button>
            <Button size="sm" onClick={remindLater}>{t('updates.dialog_remind')}</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
