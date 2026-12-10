// "Bu ağda 5555 güvenli mi?" — kablosuz geçişten önce açılan karar penceresi (wifiSafetyStore.decide). AYNI düzen her ağda:
//
//   Üst:   ne olduğu ve ana gerçek (tek cümle): 5555 şifre/eşleştirme kodu istemez.
//   Orta:  "Ağda gördüklerimiz" (kanıt satırları) ve "Ne olabilir?" / "Bilmeniz gereken" (somut sonuç, kısa).
//   Alt:   üç yol. Uyarı/tehlike: güvenli olan (eşleştirme koduyla bağlan) ilk ve odaklıdır; "yine de devam" ikinci planda, tehlikeli
//          ağda bilinçli onay kutusu ister. KENDİ AĞINDA (sakin, yeşil ton): "5555 ile devam et" ilk ve odaklıdır, eşleştirme kodu
//          ikinci seçenektir. "vazgeç" USB'de bırakır. Esc / dışarı tıklama = vazgeç (güvenli varsayılan).
//
// Renk tek başına anlam taşımaz: her satırda ikon + cümle var. Pencere her 5555 bağlantısında çıkar; "bir daha sorma" seçeneği YOKTUR.
import { useState } from 'react';
import {
  Building2, CircleHelp, Hash, Lock, LockOpen, Network, Router, ShieldAlert, ShieldCheck, ShieldQuestion, Users, Wifi,
} from 'lucide-react';
import { Dialog } from '../../ui/Dialog.jsx';
import Button from '../../ui/Button.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useWifiSafetyStore } from './wifiSafetyStore.js';
import { evidenceRows, isSafe, pairingAvailable, titleKey } from './wifiSafetyModel.js';

const ROW_ICON = { network: Wifi, host: Router, people: Users, public: Building2, open: LockOpen, crowded: Users };
const ROW_TONE = { ok: 'text-status-active', warn: 'text-warning', bad: 'text-destructive', muted: 'text-muted-foreground' };

export default function WifiSafetyDialog() {
  const dialog = useWifiSafetyStore((s) => s.dialog);
  const answer = useWifiSafetyStore((s) => s.answer);
  return (
    <Dialog
      open={Boolean(dialog)}
      onClose={() => answer('cancel')}
      label={t('wifisafety.dialog_label')}
      overlayClassName="p-3 sm:p-4"
      className="flex max-h-full max-w-[460px] flex-col overflow-hidden"
    >
      {dialog && <Body assessment={dialog.assessment} answer={answer} />}
    </Dialog>
  );
}

function Body({ assessment, answer }) {
  const safe = isSafe(assessment);
  const danger = assessment.level === 'danger';
  const unknown = !safe && !danger && assessment.reasons?.includes('unmeasured') && assessment.others == null;
  const [acknowledged, setAcknowledged] = useState(false);
  const pairOk = pairingAvailable(assessment);
  const Icon = safe ? ShieldCheck : unknown ? ShieldQuestion : ShieldAlert;

  const pairButton = (
    <Button
      variant={safe ? 'outline' : 'default'}
      autoFocus={!safe && pairOk}
      disabled={!pairOk}
      onClick={() => answer('pair')}
      className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2.5 text-left"
    >
      <span className="flex items-center gap-1.5 text-[12px]"><Hash className="size-3.5" aria-hidden="true" />{t('wifisafety.act_pair')}</span>
      <span className="pl-5 text-[10px] font-normal opacity-85">{pairOk ? t('wifisafety.act_pair_hint') : t('wifisafety.act_pair_unavailable')}</span>
    </Button>
  );

  return (
    <div className="dex-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <header className="flex shrink-0 items-start gap-3 px-4 pb-3 pt-4 sm:px-5 sm:pt-5">
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-[12px] ring-1',
            safe
              ? 'bg-status-active/12 text-status-active ring-status-active/30'
              : danger ? 'bg-destructive/10 text-destructive ring-destructive/25' : 'bg-warning/15 text-warning ring-warning/30',
          )}
          aria-hidden="true"
        >
          <Icon className="size-5" strokeWidth={1.9} />
        </span>
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold leading-tight text-foreground">{t(titleKey(assessment))}</h2>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{t('wifisafety.lead')}</p>
        </div>
      </header>

      <section className="shrink-0 px-4 pb-3 sm:px-5" aria-label={t('wifisafety.seen_title')}>
        <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{t('wifisafety.seen_title')}</h3>
        <ul className="flex flex-col gap-1 rounded-[12px] border border-border/70 bg-muted/30 p-2">
          {evidenceRows(assessment).map((row) => {
            const RowIcon = row.id === 'others' && row.tone === 'muted' ? CircleHelp : ROW_ICON[row.icon] || Network;
            return (
              <li key={row.id} className="flex items-start gap-2 px-1 py-0.5 text-[11px] leading-snug text-foreground">
                <RowIcon className={cn('mt-px size-3.5 shrink-0', ROW_TONE[row.tone])} strokeWidth={1.9} aria-hidden="true" />
                <span>{row.text}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2.5 rounded-[12px] border border-border/70 bg-background/60 px-3 py-2.5">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
            <Lock className="size-3 text-muted-foreground" aria-hidden="true" />
            {t(safe ? 'wifisafety.risk_title_safe' : 'wifisafety.risk_title')}
          </h3>
          <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">{t(safe ? 'wifisafety.risk_body_safe' : 'wifisafety.risk_body')}</p>
        </div>
      </section>

      <div className="flex shrink-0 flex-col gap-2 border-t border-border/60 bg-muted/20 px-4 py-3.5 sm:px-5 sm:py-4">
        {safe ? (
          <>
            <Button
              autoFocus
              onClick={() => answer('continue')}
              className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2.5 text-left"
            >
              <span className="text-[12px]">{t('wifisafety.act_continue_safe')}</span>
              <span className="text-[10px] font-normal opacity-85">{t('wifisafety.act_continue_safe_hint')}</span>
            </Button>
            {pairButton}
          </>
        ) : (
          <>
            {pairButton}
            <div className="flex flex-col gap-2 rounded-[10px] border border-border/70 bg-background/60 p-2.5">
              {danger && (
                <label className="flex cursor-pointer items-start gap-2 text-[10.5px] leading-snug text-foreground">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                    className="mt-px size-3.5 shrink-0 accent-primary"
                  />
                  <span>{t('wifisafety.ack_danger')}</span>
                </label>
              )}
              <Button
                variant={danger ? 'destructive-ghost' : 'outline'}
                disabled={danger && !acknowledged}
                onClick={() => answer('continue')}
                className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
              >
                <span className="text-[11.5px]">{t('wifisafety.act_continue')}</span>
                <span className="text-[10px] font-normal opacity-80">{t('wifisafety.act_continue_hint')}</span>
              </Button>
            </div>
          </>
        )}

        <Button variant="ghost" size="sm" autoFocus={!safe && !pairOk} onClick={() => answer('cancel')} className="w-full">
          {t('wifisafety.act_cancel')}
        </Button>
        <p className="px-0.5 text-center text-[9.5px] leading-snug text-muted-foreground">{t('wifisafety.privacy')}</p>
      </div>
    </div>
  );
}
