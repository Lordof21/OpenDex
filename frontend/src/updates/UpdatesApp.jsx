// Güncellemeler — bir pencerenin tüm içeriği. OpenDeX yalnızca BİLGİLENDİRİR: yeni sürüm var mı gösterir, notlarını okutur,
// sürüm sayfasını açar. İnternet yoksa ya da başka bir şey ters giderse NE olduğunu söyler ve son bilinen sonucu korur.
//
//   ┌ ana kart (durum) ───────────────┐   hata, son bilinen sonucu SİLMEZ: kartın üstünde bir şerit olur
//   │ simge · başlık · ayrıntı · eylem │
//   ├ Yenilikler (sürüm notları) ─────┤
//   ├ Ayarlar (otomatik denetim, kanal)┤
//   └ Sürüm · kurulum biçimi · bağlantılar
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownToLine, CheckCircle2, CircleAlert, ExternalLink, Loader2, RefreshCw, ShieldAlert, ShieldCheck, TriangleAlert, WifiOff,
} from 'lucide-react';
import Button from '../ui/Button.jsx';
import { Switch } from '../ui/Switch.jsx';
import { cn } from '../lib/utils.js';
import { openExternal } from '../lib/openExternal.js';
import { useContainerSize, useLayoutMode } from '../files/useContainerSize.js';
import { updateSettings, useLiveSettings } from '../settings/liveSettings.js';
import { Callout, Chip } from '../settings/controls.jsx';
import ReleaseNotes from './ReleaseNotes.jsx';
import { useUpdatesStore } from './updatesStore.js';
import { heroModel, installKindLabel, notesFor, timeAgo } from './updatesModel.js';
import { t } from '../i18n/index.js';

const REPO_RELEASES = 'https://github.com/Lordof21/OpenDex/releases';
const TONE_BOX = {
  primary: 'from-primary/[0.12] border-primary/25',
  success: 'from-status-active/[0.12] border-status-active/25',
  warning: 'from-warning/[0.14] border-warning/30',
  danger: 'from-destructive/[0.10] border-destructive/30',
  neutral: 'from-muted/50 border-border/70',
};
const TONE_ICON = {
  primary: 'bg-primary text-primary-foreground',
  success: 'bg-status-active text-image-foreground',
  warning: 'bg-warning text-image-foreground',
  danger: 'bg-destructive text-destructive-foreground',
  neutral: 'bg-muted text-muted-foreground',
};

function heroIcon(hero) {
  if (hero.checking) return Loader2;
  if (hero.id === 'uptodate') return CheckCircle2;
  if (hero.id === 'available') return hero.title.includes('—') ? ShieldAlert : ArrowDownToLine;
  if (hero.id === 'error') return hero.error?.code === 'offline' ? WifiOff : hero.tone === 'danger' ? CircleAlert : TriangleAlert;
  if (hero.id === 'skipped' || hero.id === 'policy') return ShieldCheck;
  return RefreshCw;
}

const ACTION_LABEL = {
  check: () => t('updates.action_check'),
  retry: () => t('updates.action_retry'),
  open_download: () => t('updates.action_open_download'),
  open_release: () => t('updates.action_open_release'),
  skip: () => t('updates.action_skip'),
  unskip: () => t('updates.action_unskip'),
};

/** Her `step` ms'de bir yeniden çizdirir ("3 dk önce" yaşlansın). */
function useNow(step = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), step);
    return () => clearInterval(id);
  }, [step]);
  return now;
}

function Hero({ hero, narrow, onAction }) {
  const Icon = heroIcon(hero);
  return (
    <section
      aria-live="polite"
      data-testid="updates-hero"
      data-state={hero.id}
      className={cn('relative overflow-hidden rounded-2xl border bg-gradient-to-br to-transparent p-4', TONE_BOX[hero.tone] || TONE_BOX.neutral)}
    >
      <div className={cn('flex gap-3.5', narrow ? 'flex-col' : 'items-center')}>
        <span className={cn('grid size-12 shrink-0 place-items-center rounded-2xl shadow-xs', TONE_ICON[hero.tone] || TONE_ICON.neutral)} aria-hidden="true">
          <Icon className={cn('size-6', hero.checking && 'animate-spin')} strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold leading-[22px] text-foreground" data-testid="updates-hero-title">{hero.title}</h2>
          {hero.detail && <p className="mt-0.5 text-[12px] leading-[17px] text-muted-foreground" data-testid="updates-hero-detail">{hero.detail}</p>}
          {hero.error?.detail && hero.error.code !== 'disabled_by_policy' && (
            <p className="mt-1 select-text break-all font-mono text-[10px] text-muted-foreground/80" data-testid="updates-hero-technical">{hero.error.detail}</p>
          )}
        </div>
        {hero.actions.length > 0 && (
          <div className={cn('flex shrink-0 flex-wrap gap-1.5', narrow ? 'w-full' : 'flex-col items-stretch')}>
            {hero.actions.map((id) => {
              const primary = id === hero.primary;
              const busy = hero.checking && (id === 'check' || id === 'retry');
              return (
                <Button
                  key={id}
                  size="sm"
                  variant={primary ? 'default' : 'ghost'}
                  loading={busy}
                  disabled={hero.checking && (id === 'check' || id === 'retry')}
                  startIcon={id === 'open_download' || id === 'open_release' ? <ExternalLink className="size-3.5" aria-hidden="true" /> : undefined}
                  className={narrow ? 'flex-1' : undefined}
                  onClick={() => onAction(id)}
                >
                  {busy ? t('updates.action_checking') : ACTION_LABEL[id]()}
                </Button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function SettingRow({ title, description, checked, onChange, disabled, testId }) {
  return (
    <div className="flex items-start gap-3 px-3.5 py-3" data-testid={testId}>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-medium leading-[16px] text-foreground">{title}</p>
        <p className="mt-0.5 text-[11px] leading-[16px] text-muted-foreground">{description}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </div>
  );
}

export default function UpdatesApp() {
  const snap = useUpdatesStore((s) => s.snap);
  const checking = useUpdatesStore((s) => s.checking);
  const unreachable = useUpdatesStore((s) => s.unreachable);
  const live = useLiveSettings('updates-app');
  const now = useNow();
  const [rootRef, size] = useContainerSize();
  const narrow = useLayoutMode(size.width) === 'compact';

  // Açılışta anlık görüntü; bir denetim sürerken (zamanlayıcı başlattıysa) izle; odağa dönünce tazele.
  useEffect(() => { useUpdatesStore.getState().load(); }, []);
  useEffect(() => {
    if (snap?.phase !== 'checking') return undefined;
    const id = setInterval(() => useUpdatesStore.getState().load(), 1500);
    return () => clearInterval(id);
  }, [snap?.phase]);
  useEffect(() => {
    const refresh = () => useUpdatesStore.getState().load();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  // İnternet geri gelince (çevrimdışı/ulaşılamıyor hatası varken) kendiliğinden yeniden dene.
  const autoRetry = snap?.error && ['offline', 'unreachable'].includes(snap.error.code);
  useEffect(() => {
    if (!autoRetry) return undefined;
    const retry = () => useUpdatesStore.getState().check();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [autoRetry]);

  const hero = heroModel(snap, { nowMs: now, checking });
  const releasesUrl = snap?.releases_url || REPO_RELEASES;
  const notes = notesFor(snap);

  const onAction = useCallback((id) => {
    const store = useUpdatesStore.getState();
    if (id === 'check' || id === 'retry') store.check();
    else if (id === 'open_download') openExternal(store.snap?.latest?.html_url || releasesUrl);
    else if (id === 'open_release') openExternal(releasesUrl);
    else if (id === 'skip' && store.snap?.latest) store.skip(store.snap.latest.version);
    else if (id === 'unskip') store.unskip();
  }, [releasesUrl]);

  const autoOn = live?.update_check_enabled ?? snap?.auto_check ?? true;
  const betaOn = (live?.update_channel ?? snap?.channel) === 'beta';
  const change = (patch) => updateSettings(patch).then(() => useUpdatesStore.getState().load()).catch(() => {});

  return (
    <div ref={rootRef} className="h-full w-full overflow-y-auto bg-background text-foreground" data-testid="updates-app">
      <div className={cn('mx-auto flex max-w-[720px] flex-col gap-4 p-4', narrow && 'p-3')}>
        {unreachable && (
          <Callout tone="warn" title={t('updates.backend_unreachable_title')}>{t('updates.backend_unreachable_hint')}</Callout>
        )}

        <Hero hero={hero} narrow={narrow} onAction={onAction} />

        {hero.banner && (
          <Callout tone="warn" title={hero.banner.title} className="-mt-1" action={
            hero.banner.retryable ? (
              <Button size="xs" variant="outline" loading={checking} onClick={() => onAction('retry')}>{t('updates.action_retry')}</Button>
            ) : null
          }>
            {hero.banner.hint} {t('updates.banner_known')}
          </Callout>
        )}

        {snap?.dev_fake_current && <Callout tone="tip">{t('updates.fake_current', { version: snap.current })}</Callout>}

        <ReleaseNotes heading={notes.heading} releases={notes.releases} />

        <section aria-label={t('updates.settings_title')} className="space-y-1.5">
          <h3 className="px-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('updates.settings_title')}</h3>
          <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-muted/30">
            <SettingRow
              testId="updates-auto"
              title={t('updates.auto_title')}
              description={snap?.policy_disabled ? t('updates.auto_policy') : t('updates.auto_desc')}
              checked={Boolean(autoOn) && !snap?.policy_disabled}
              disabled={Boolean(snap?.policy_disabled)}
              onChange={() => change({ update_check_enabled: !autoOn })}
            />
            <SettingRow
              testId="updates-beta"
              title={t('updates.beta_title')}
              description={t('updates.beta_desc')}
              checked={betaOn}
              onChange={() => change({ update_channel: betaOn ? 'stable' : 'beta' })}
            />
            {snap?.skipped_version && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5" data-testid="updates-skipped">
                <p className="text-[11.5px] text-muted-foreground">{t('updates.skipped_label', { version: snap.skipped_version })}</p>
                <Button size="xs" variant="ghost" onClick={() => onAction('unskip')}>{t('updates.action_unskip')}</Button>
              </div>
            )}
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border/60 pt-3 text-[11px] text-muted-foreground" data-testid="updates-footer">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="font-mono font-semibold tabular-nums text-foreground">{t('updates.footer_version', { version: snap?.current ?? '…' })}</span>
            {snap?.install?.kind && <Chip>{installKindLabel(snap.install.kind)}</Chip>}
            {snap?.last_checked_at != null && <span>{t('updates.footer_checked', { when: timeAgo(snap.last_checked_at, now) })}</span>}
          </span>
          <span className="flex items-center gap-1">
            <Button size="2xs" variant="ghost" startIcon={<ExternalLink className="size-3" aria-hidden="true" />} onClick={() => openExternal(releasesUrl)}>
              {t('updates.footer_all_versions')}
            </Button>
          </span>
        </footer>
      </div>
    </div>
  );
}
