// Uygulama kilidi katmanı. Telefondaki OEM AppLock'u (Xiaomi / Samsung) pencere içinde bir durum olarak anlatır:
//   waiting   — kilit soruldu; kullanıcı telefonda parmak izini okutacak
//   cancelled — kilit ekranı jestle / ana ekranla kapatıldı (açılmadı)
//   timeout   — şifre telefonda girilmek istendi ama girilmedi
// Kilit pencerenin kendi ekranında durur, telefonda yalnız parmak izi penceresi çıkar. Süre sınırı yoktur: geri sayım gösterilmez.
// Şifre penceredeki siyah kilit sayfasına yazılamaz; "Şifreyi telefonda gir" o sayfayı telefonun ekranına alır.
import React from 'react';
import { Fingerprint, KeyRound, LockKeyhole, RotateCw, Smartphone, TimerOff, X } from 'lucide-react';
import Button from '../../ui/Button.jsx';
import { t } from '../../i18n/index.js';
import { resolveAppDisplayName } from '../../desktop/appRegistry.js';
import {
  OverlayActions,
  OverlayGlyph,
  OverlayLayer,
  OverlayPanel,
  OverlayStatus,
  OverlayText,
  OverlayTitle,
  mayTakeFocus,
  useActionSize,
  useBusyAction,
  useOverlaySize,
} from './overlayKit.jsx';

function Body({ phase, pkg, title, windowId, onReclaim, onWakeDevice, onRetryPrompt, onEnterOnPhone, onDismiss }) {
  const size = useOverlaySize();
  const app = resolveAppDisplayName(pkg, title) || t('overlay.bu_uygulama');
  const [wake, waking] = useBusyAction(onWakeDevice, 800);
  const [retry, retrying] = useBusyAction(onRetryPrompt, 800);
  const [enterOnPhone, entering] = useBusyAction(onEnterOnPhone, 800);
  const [reclaim, reclaiming] = useBusyAction(onReclaim);
  const primarySize = useActionSize(true);
  const actionSize = useActionSize();
  const waiting = phase === 'waiting';
  const roomy = size !== 'xs';

  const copy = {
    waiting: [t('overlay.kilit_baslik_bekleniyor'), t('overlay.kilit_aciklama_bekleniyor', { app })],
    cancelled: [t('overlay.kilit_iptal_baslik'), t('overlay.kilit_iptal_aciklama')],
    timeout: [t('overlay.kilit_zaman_baslik'), t('overlay.kilit_zaman_aciklama')],
  }[phase] || [];

  return (
    <OverlayPanel labelledBy="applock-title" describedBy="applock-text">
      <OverlayGlyph
        icon={waiting ? Fingerprint : phase === 'timeout' ? TimerOff : LockKeyhole}
        tone={waiting ? 'ok' : 'warn'}
        pulse={waiting}
      />

      <div className="flex flex-col items-center gap-1">
        <OverlayTitle id="applock-title">{copy[0]}</OverlayTitle>
        <OverlayText id="applock-text" hideOnXs>{copy[1]}</OverlayText>
      </div>

      {waiting && <OverlayStatus>{t('overlay.kilit_durum_bekleniyor')}</OverlayStatus>}

      <OverlayActions>
        <Button
          size={waiting ? actionSize : primarySize}
          variant={waiting ? 'outline' : undefined}
          loading={retrying}
          onClick={retry}
          startIcon={<RotateCw className="size-3.5" />}
          autoFocus={!waiting && mayTakeFocus(windowId)}
        >
          {phase === 'timeout' ? t('overlay.tekrar_dene') : t('overlay.kilidi_yeniden_iste')}
        </Button>
        {roomy && (
          <Button size={actionSize} variant="outline" loading={entering} onClick={enterOnPhone} startIcon={<KeyRound className="size-3.5" />}>
            {t('overlay.sifreyi_telefonda_gir')}
          </Button>
        )}
        {roomy && (
          <Button size={actionSize} variant="ghost" loading={waking} onClick={wake} startIcon={<Smartphone className="size-3.5" />}>
            {waking ? t('window.uyandiriliyor') : t('window.ekrani_uyandir')}
          </Button>
        )}
        {phase === 'timeout' && roomy && (
          <Button size={actionSize} variant="ghost" loading={reclaiming} onClick={reclaim}>
            {reclaiming ? t('window.kontrol_ediliyor') : t('window.kilidi_actim_devam_et')}
          </Button>
        )}
        <Button
          size={actionSize}
          variant="ghost"
          onClick={onDismiss}
          className="text-muted-foreground"
          aria-label={roomy ? undefined : t('common.kapat')}
          startIcon={roomy ? undefined : <X className="size-3.5" />}
        >
          {roomy ? t('common.kapat') : null}
        </Button>
      </OverlayActions>
    </OverlayPanel>
  );
}

export default function AppLockOverlay({ phase = 'waiting', pkg, title, ...handlers }) {
  return (
    <OverlayLayer tone="veil" data-testid="applock-overlay" data-phase={phase}>
      <Body phase={phase} pkg={pkg} title={title} {...handlers} />
    </OverlayLayer>
  );
}
