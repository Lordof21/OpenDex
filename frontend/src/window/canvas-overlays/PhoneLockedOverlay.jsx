// "Telefonun kilitli" katmanı. Telefonun ekran kilidi gelince UYGULAMA KİLİDİ olan uygulama kilidini yeniden sorar ve telefon açılana
// kadar bekler; kart yalnız onun penceresinde çıkar (VideoCanvas), kilitsiz uygulama çalışmaya devam eder. Telefonun
// kilidi açılınca (daemon `phone_locked` durumunu anında iter) kendiliğinden kalkar.
import React, { useState } from 'react';
import { LockKeyhole, Smartphone } from 'lucide-react';
import Button from '../../ui/Button.jsx';
import { t } from '../../i18n/index.js';
import {
  OverlayActions,
  OverlayGlyph,
  OverlayLayer,
  OverlayPanel,
  OverlayText,
  OverlayTitle,
  useActionSize,
  useBusyAction,
} from './overlayKit.jsx';

function Body({ onWakeDevice, onDismiss }) {
  const [wake, waking] = useBusyAction(onWakeDevice, 800);
  const primarySize = useActionSize(true);
  const actionSize = useActionSize();
  return (
    <OverlayPanel role="status" labelledBy="phone-locked-title" describedBy="phone-locked-text">
      <OverlayGlyph icon={LockKeyhole} tone="primary" />
      <div className="flex flex-col items-center gap-1">
        <OverlayTitle id="phone-locked-title">{t('overlay.telefon_kilitli_baslik')}</OverlayTitle>
        <OverlayText id="phone-locked-text" hideOnXs>{t('overlay.telefon_kilitli_aciklama')}</OverlayText>
      </div>
      <OverlayActions>
        <Button size={primarySize} loading={waking} onClick={wake} startIcon={<Smartphone className="size-3.5" />}>
          {waking ? t('window.uyandiriliyor') : t('window.ekrani_uyandir')}
        </Button>
        <Button size={actionSize} variant="ghost" className="text-muted-foreground" onClick={onDismiss}>{t('common.kapat')}</Button>
      </OverlayActions>
    </OverlayPanel>
  );
}

export default function PhoneLockedOverlay({ onWakeDevice }) {
  const [dismissed, setDismissed] = useState(false);   // until the next lock (the card is unmounted while the phone is unlocked)
  if (dismissed) return null;
  return (
    <OverlayLayer tone="veil" data-testid="phone-locked-overlay">
      <Body onWakeDevice={onWakeDevice} onDismiss={() => setDismissed(true)} />
    </OverlayLayer>
  );
}
