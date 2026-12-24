import { api } from '../lib/api.js';
import { BASE, ensureApiToken, isBackendUntrusted } from '../lib/apiToken.js';
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Layers,
  Minus,
  RotateCw,
  Smartphone,
} from 'lucide-react';
import { bootSteps } from './bootSteps.js';
import Button from '../ui/Button.jsx';
import { inTauri } from '../lib/isTauri.js';
import { invokeShell } from '../lib/tauriShell.js';
import { openExternal } from '../lib/openExternal.js';
import { issueUrl } from '../setup/setupModel.js';
import AdbSetupPanel from './AdbSetupPanel.jsx';
import { t } from '../i18n/index.js';

const HEALTH_POLL_MS = 350;
const HEALTH_MAX_ATTEMPTS = 35; // ≈ 12 s for the backend process to answer at all
const STARTUP_POLL_MS = 300; // /api/startup is in-memory on the backend: it asks neither adb nor the phone
// A binding that never settles (an unanswered RSA prompt, a phone that keeps dropping) must not hold the desktop: past
// this the desktop opens with whatever is known, and its own connection UI takes over.
const STARTUP_MAX_MS = 25_000;
const READY_HOLD_MS = 450; // "Masaüstü hazır" stays readable for a moment before the splash fades

const STEP_ICONS = { core: Cpu, device: Smartphone, daemon: Activity, services: Layers };

export default function BootSplash({ onReady }) {
  const [stage, setStage] = useState({ core: 'pending', snapshot: null });
  const [run, setRun] = useState(0); // "Yeniden dene" starts the checks over without reloading the page
  // No adb on this computer: the steps give way to the install flow (AdbSetupPanel) and stay away until it has shown its
  // "adb hazır" moment — the boot must not end underneath it.
  const [setupOpen, setSetupOpen] = useState(false);
  const setupOpenRef = useRef(false);
  setupOpenRef.current = setupOpen;
  // The parent passes a fresh arrow on every render; reading it through a ref keeps the checks below from restarting.
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    let active = true;
    let timer;
    let healthAttempts = 0;
    let coreOkAt = 0;
    const later = (fn, ms) => { timer = setTimeout(fn, ms); };
    const finish = () => later(() => { if (active) onReadyRef.current(); }, READY_HOLD_MS);

    const pollStartup = async () => {
      let snapshot;
      try {
        snapshot = await api.get('/api/startup');
      } catch {
        snapshot = null;
      }
      if (!active) return;
      if (!snapshot) {
        // No startup state to show (an older backend, a refused token): the core is up — the desktop can open.
        setStage({ core: 'ok', snapshot: null });
        finish();
        return;
      }
      setStage({ core: 'ok', snapshot });
      // While the user installs adb the boot is waiting for THEM: the time limit below counts from when adb is there.
      if (snapshot.adb === 'missing') coreOkAt = Date.now();
      const settled = bootSteps('ok', snapshot).done && !setupOpenRef.current;
      if (settled || Date.now() - coreOkAt > STARTUP_MAX_MS) finish();
      else later(pollStartup, STARTUP_POLL_MS);
    };

    const checkHealth = async () => {
      healthAttempts += 1;
      try {
        // /api/health is the one unauthenticated route; the token is resolved right after (Tauri IPC / dev define).
        const res = await fetch(`${BASE}/api/health`);
        if (res.ok) {
          await ensureApiToken();
          if (!active) return;
          if (isBackendUntrusted()) {
            setStage({ core: 'untrusted', snapshot: null });
            return;
          }
          coreOkAt = Date.now();
          setStage({ core: 'ok', snapshot: null });
          pollStartup();
          return;
        }
      } catch { /* backend still starting */ }
      if (!active) return;
      if (healthAttempts < HEALTH_MAX_ATTEMPTS) later(checkHealth, HEALTH_POLL_MS);
      else setStage({ core: 'error', snapshot: null });
    };

    setStage({ core: 'pending', snapshot: null });
    checkHealth();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [run]);

  const { steps, progress: progressPercent, headline, blocked } = bootSteps(stage.core, stage.snapshot);
  const untrusted = stage.core === 'untrusted';
  const failed = stage.core === 'error' || untrusted;
  useEffect(() => { if (blocked) setSetupOpen(true); }, [blocked]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.99, filter: 'blur(10px)' }}
      transition={{ duration: 0.45, ease: 'easeOut' }}
      className="fixed inset-0 z-headsUpToast flex flex-col items-center justify-center overflow-hidden bg-background select-none"
    >
      {/* ── Masaüstü Skeleton Arka Plan ─────────────────────────────────────── */}
      <div className="pointer-events-none absolute inset-0 z-0 opacity-60 transition-opacity duration-700">
        {/* Sol üst: Uygulama ikonu iskeletleri */}
        <div className="p-8 grid grid-cols-2 sm:grid-cols-3 gap-6 w-fit">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="flex flex-col items-center gap-2">
              <div className="relative size-12 rounded-2xl bg-muted border border-border/40 overflow-hidden shadow-sm">
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/5 to-transparent animate-shimmer" />
              </div>
              <div className="relative h-2.5 w-12 rounded bg-muted overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
              </div>
            </div>
          ))}
        </div>

        {/* Orta: Pencere iskelet çerçevesi */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[720px] max-w-[90vw] h-[400px] rounded-2xl border border-border/30 bg-popover/75 shadow-xl liquid-edge overflow-hidden hidden md:block">
          {/* Titlebar iskelet */}
          <div className="h-10 border-b border-border/30 bg-muted/30 px-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="size-3 rounded-full bg-window-close/30" />
              <div className="size-3 rounded-full bg-window-minimize/30" />
              <div className="size-3 rounded-full bg-window-expand/30" />
            </div>
            <div className="relative h-3 w-32 rounded bg-muted overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
            </div>
            <div className="size-4" />
          </div>
          {/* Pencere içi iskelet */}
          <div className="p-6 space-y-4">
            <div className="relative h-28 rounded-2xl bg-muted/50 border border-border/25 overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/5 to-transparent animate-shimmer" />
            </div>
            <div className="grid grid-cols-3 gap-4">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="relative h-20 rounded-2xl bg-muted/50 border border-border/25 overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/5 to-transparent animate-shimmer" />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Alt: Taskbar iskelet */}
        <div className="fixed bottom-0 inset-x-0 h-[50px] border-t border-border/30 bg-taskbar liquid-edge px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="relative size-9 rounded-full bg-muted border border-border/40 overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/10 to-transparent animate-shimmer" />
            </div>
            <div className="relative size-9 rounded-full bg-muted/70 border border-border/30 overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
            </div>
            <div className="h-4 w-px bg-border/50 mx-1" />
            {[...Array(4)].map((_, i) => (
              <div key={i} className="relative size-9 rounded-full bg-muted/50 border border-border/25 overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <div className="relative h-4 w-12 rounded bg-muted/60 overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
            </div>
            <div className="relative h-6 w-20 rounded-full bg-muted/60 border border-border/30 overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-foreground/8 to-transparent animate-shimmer" />
            </div>
          </div>
        </div>
      </div>

      {/* ── Merkez HUD Kartı ─────────────────────────────────────────────────── */}
      <motion.div
        initial={{ scale: 0.97, y: 12 }}
        animate={{ scale: 1, y: 0 }}
        transition={{ duration: 0.38, ease: 'easeOut' }}
        className="relative z-10 flex flex-col items-center w-full max-w-[460px] rounded-[24px] border border-border/80 bg-popover/95 liquid-edge shadow-[var(--shadow-window)] p-6 sm:p-8"
      >
        {/* ── Logo ──────────────────────────────────────────────────────────── */}
        <div className="relative mb-5 flex items-center justify-center">
          <div className="relative size-16 rounded-2xl border border-border/60 bg-muted/50 p-0.5 shadow-md flex items-center justify-center overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-transparent to-primary/5" />
            <motion.div
              animate={{ scale: [1, 1.06, 1] }}
              transition={{ repeat: Infinity, duration: 2.4, ease: 'easeInOut' }}
              className="relative flex items-center justify-center text-primary"
            >
              {/* OpenDeX işareti: şeffaf maske (public/brand/logo-mark.svg), rengi tema token'ından (--primary) gelir: açıkta mürekkep, koyuda krem. */}
              <span
                aria-hidden="true"
                className="block size-10 bg-primary drop-shadow-sm"
                style={{
                  maskImage: 'url(/brand/logo-mark.svg)',
                  WebkitMaskImage: 'url(/brand/logo-mark.svg)',
                  maskSize: 'contain',
                  WebkitMaskSize: 'contain',
                  maskRepeat: 'no-repeat',
                  WebkitMaskRepeat: 'no-repeat',
                  maskPosition: 'center',
                  WebkitMaskPosition: 'center',
                }}
              />
            </motion.div>
          </div>
        </div>

        {/* ── Başlık ────────────────────────────────────────────────────────── */}
        <div className="text-center mb-5">
          <div className="flex items-center justify-center gap-2 mb-1">
            <h1 className="text-[22px] font-black tracking-tight text-foreground">
              {t('startup.open')}<span className="text-primary">{t('startup.dex')}</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-primary/12 text-primary border border-primary/20">
              v{__APP_VERSION__}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground font-medium">
            {t('startup.yeni_nesil_android_masaustu_ve_coklu')}
          </p>
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {setupOpen && !failed ? (
        <motion.div
          key="adb-setup"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="w-full"
        >
          {/* ── bilgisayarda adb yok: kurulum akışı (AdbSetupPanel) adımların yerini alır ── */}
          <AdbSetupPanel
            resolved={stage.snapshot?.adb === 'ok'}
            version={stage.snapshot?.adb_version ?? null}
            onDone={() => setSetupOpen(false)}
          />
        </motion.div>
        ) : (
        <motion.div
          key="boot-steps"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="w-full"
        >
        {/* ── Telefon izin bekliyor: kullanıcının yapacağı tek iş, büyük yazıyla ── */}
        {stage.snapshot?.device === 'unauthorized' && (
          <div role="alert" className="mb-4 flex w-full items-start gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3 text-left">
            <Smartphone className="mt-0.5 size-5 shrink-0 text-warning" strokeWidth={1.9} />
            <div>
              <p className="text-[15px] font-semibold leading-5 text-foreground">{t('pair.usb_allow')}</p>
              <p className="mt-0.5 text-[12px] leading-[17px] text-muted-foreground">{t('pair.usb_allow_help')}</p>
            </div>
          </div>
        )}

        {/* ── İlerleme Çubuğu ───────────────────────────────────────────────── */}
        <div className="w-full mb-5">
          <div className="flex items-center justify-between text-[11px] font-semibold mb-1.5">
            <span className="text-muted-foreground flex min-w-0 items-center gap-1.5">
              <span className={`size-1.5 rounded-full ${failed ? 'bg-destructive' : 'bg-primary animate-ping'}`} />
              <span className="truncate" aria-live="polite">{headline}</span>
            </span>
            <span className="font-mono text-primary tabular-nums">{progressPercent}%</span>
          </div>
          <div className="relative h-2 w-full rounded-full bg-muted overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-primary relative"
              initial={{ width: '15%' }}
              animate={{ width: `${progressPercent}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
            >
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-primary-foreground/20 to-transparent animate-shimmer" />
            </motion.div>
          </div>
        </div>

        {/* ── Sistem Adımları (gerçek durum: bootSteps.js) ─────────────────── */}
        <div className="w-full flex flex-col gap-1.5 mb-4">
          {steps.map((step) => {
            const Icon = STEP_ICONS[step.id];
            const settled = step.status === 'done' || step.status === 'warn' || step.status === 'skipped';
            const current = step.status === 'active';
            return (
              <div
                key={step.id}
                className={`flex items-center justify-between gap-2 p-1.5 rounded-2xl border transition-all duration-200 ${
                  step.status === 'error'
                    ? 'border-destructive/40 bg-card text-foreground'
                    : settled
                    ? 'border-border/70 bg-card text-foreground shadow-xs'
                    : current
                    ? 'border-primary/40 bg-card text-foreground shadow-xs'
                    : 'border-border/50 bg-card/60 text-muted-foreground opacity-60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`size-8 rounded-full flex items-center justify-center shrink-0 ${
                    step.status === 'done'
                      ? 'bg-status-active/12 text-status-active'
                      : step.status === 'warn'
                      ? 'bg-warning/12 text-warning'
                      : step.status === 'error'
                      ? 'bg-destructive/12 text-destructive'
                      : current
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    <Icon className="size-3.5" />
                  </div>
                  <div className="min-w-0 text-left">
                    <p className="text-[12px] font-semibold truncate leading-tight">{step.label}</p>
                    <p className="text-[11px] opacity-70 truncate" title={step.detail}>{step.detail}</p>
                  </div>
                </div>

                <div className="shrink-0 ml-2" aria-label={step.status}>
                  {step.status === 'done' ? (
                    <CheckCircle2 className="size-4 text-status-active" />
                  ) : step.status === 'warn' ? (
                    <AlertTriangle className="size-4 text-warning" />
                  ) : step.status === 'error' ? (
                    <AlertTriangle className="size-4 text-destructive" />
                  ) : step.status === 'skipped' ? (
                    <Minus className="size-4 text-muted-foreground" />
                  ) : current ? (
                    <div className="size-4 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                  ) : (
                    <div className="size-2 rounded-full bg-border mx-1" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
        </motion.div>
        )}
        </AnimatePresence>

        {/* ── Hata Durumu ───────────────────────────────────────────────────── */}
        <AnimatePresence>
          {failed && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="w-full pt-3 border-t border-border/50"
            >
              <div className="flex items-start gap-2.5 p-3 rounded-2xl border border-destructive/30 bg-card shadow-xs text-foreground mb-3">
                <AlertTriangle className="size-4 text-destructive shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-foreground mb-0.5">{t('startup.baglanti_kurulamadi')}</p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {untrusted ? t('startup.portu_baska_program_tutuyor') : t('startup.opendex_arka_uc_servisi_yanit')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setRun((n) => n + 1)}
                className="w-full flex items-center justify-center gap-2 h-12 rounded-full bg-primary text-primary-foreground text-[12px] font-semibold transition-[background-color,transform] hover:bg-primary/90 active:scale-[0.99] cursor-pointer"
              >
                <RotateCw className="size-3.5" />
                <span>{t('startup.yeniden_dene')}</span>
              </button>
              <div className="mt-2 flex justify-center gap-2">
                {inTauri() && <Button variant="outline" size="lg" onClick={() => invokeShell('open_log_folder')}>{t('startup.open_log')}</Button>}
                <Button variant="ghost" size="lg" onClick={() => openExternal(issueUrl({ report: { version: __APP_VERSION__ } }))}>{t('setup.report')}</Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

    </motion.div>
  );
}
