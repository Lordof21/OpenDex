// Medya merkezi — "Afiş". Telefondaki tüm medya oturumlarının tek yönetim yüzeyi (tasarım: docs/design/MEDIA_CENTER.md).
//
//   kapak    panelin tepesinde kenardan kenara; üstünde uygulama + ses yolu rozetleri (PosterArt)
//   başlık   durum satırı + Instrument Serif şarkı adı + sanatçı — albüm, kapağın erime bölgesine biner (TrackHeadline)
//   zaman    süreler kaydırıcının iki yanında (Scrubber lg / inline)
//   denetim  ⟲10 · önceki · oynat (dönüşen glif) · sonraki · 10⟳ (Transport)
//   akışlar  diğer oturumlar kontak tabakası olarak; "Tümünü duraklat" burada (SessionSheet)
//   boş      telefon bağlı değil / çalan yok (EmptyStage)
// Panel zemini kapaktan renk alır (--media-surface); vurgu rengi (--media-ink) tüm panele tek kaynaktan akar.
// Açılınca odak panele geçer (kısayollar çalışsın), kapanınca önceki öğeye döner. Kısayollar: K/Boşluk · J/L · N/P.
// Hareket yalnız transform/opacity; "hareketi azalt" tercihinde kademeli giriş ve kaymalar kapanır.

import React, { forwardRef, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import HelperNote from '../../devices/HelperNote.jsx';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, ExternalLink, Pause } from 'lucide-react';
import { EmbeddedPanel, PanelShell } from '../PanelShell.jsx';
import RouteChip from '../RouteChip.jsx';
import AppIcon from '../../ui/AppIcon.jsx';
import { Scrubber } from '../../ui/media/Scrubber.jsx';
import { useArtAccent } from '../../ui/media/mediaAccent.js';
import { useSessionClock } from '../../ui/media/useSessionClock.js';
import { useSystemStore } from '../../state/systemStore.js';
import { getAlbumArtUrl } from '../../lib/utils.js';
import { describeLink, openPageOnPc, usePackagePageLink } from '../../links/pageLinks.js';
import { PosterArt } from './PosterArt.jsx';
import { TrackHeadline } from './TrackHeadline.jsx';
import { Transport } from './Transport.jsx';
import { SessionSheet } from './SessionSheet.jsx';
import { SessionTabs } from './SessionTabs.jsx';
import { SoundDock } from './SoundDock.jsx';
import { EmptyStage } from './EmptyStage.jsx';
import { playbackStatus, shortcutFor, skipPercent } from './mediaCenterModel.js';
import { riseEnter, stageVariants } from './choreography.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

// Kapağın üstündeki rozetler: sıvı cam (index.css `.liquid-glass`), geri düğmesi ve sekmelerle aynı. Bulanıklık hiç animasyonlanmaz;
// hover yalnız ölçeği ve parlaklığı değiştirir. Konumlanmış olmalıdır (yansımalar içine çizilir).
export const ART_CHIP = 'liquid-glass relative h-7 text-foreground';

function AppChip({ session, onOpenApp }) {
  return (
    <button
      type="button"
      disabled={!session.package}
      onClick={() => onOpenApp?.(session.package)}
      className={`group/app inline-flex min-w-0 max-w-[60%] cursor-pointer items-center gap-1.5 rounded-full pl-1 pr-2.5 text-[11.5px] font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${ART_CHIP}`}
      data-tooltip={t('taskbar.source_uygulamasina_git', { source: session.source })}
      data-tooltip-position="bottom"
      data-tooltip-align="start"
      aria-label={t('taskbar.source_uygulamasini_ac', { source: session.source })}
    >
      {session.package ? <AppIcon pkg={session.package} size={20} className="shrink-0 rounded-full" /> : null}
      <span className="truncate">{session.source}</span>
      <ArrowUpRight className="size-3 shrink-0 opacity-60 transition-transform duration-150 group-hover/app:-translate-y-px group-hover/app:translate-x-px" aria-hidden="true" />
    </button>
  );
}

/**
 * "PC'de aç": çalan uygulama gösterdiği sayfanın adresini bildiriyorsa (YouTube: izlenen video ve saniye) sayfa bilgisayarın tarayıcısında
 * açılır, telefondaki oynatma durur. Bildirmeyen uygulamada (müzik uygulamaları) düğme hiç görünmez.
 */
function PcChip({ session }) {
  const link = usePackagePageLink(session.package, Boolean(session.package), session.title);
  if (!link) return null;
  const label = t('links.pc_de_ac');
  return (
    <button
      type="button"
      onClick={() => openPageOnPc({ package: session.package }, link)}
      className={`grid w-7 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-150 hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${ART_CHIP}`}
      data-tooltip={`${label} · ${describeLink(link)}`}
      data-tooltip-position="bottom"
      data-tooltip-align="end"
      aria-label={`${label}: ${describeLink(link)}`}
      data-testid="media-open-on-pc"
    >
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </button>
  );
}

/** Seçili oturumun afişi. Saat burada tutulur; panelin kısayolları `apiRef` üzerinden aynı eylemleri çağırır. */
function NowPlaying({ session, sessions, playing, apiRef, onSelect, onToggle, onStep, onSeek, onOpenApp, onPauseAll }) {
  const clock = useSessionClock(session);
  // Tepsi panelinde sayfa sabit boyludur: kapak kalan yeri alır, denetimler dibe yaslanır, ses satırı da buradadır.
  const embedded = useContext(EmbeddedPanel);
  // Tepsi panelinde birden çok akış: kapağın üstünde sekmeler; liste yoktur.
  const many = embedded && sessions.length > 1;
  const playingCount = sessions.filter((s) => s.is_playing).length;
  // Geçiş yönü (sonraki +1 / önceki -1): kapak geçişi hazır olunca bu yönden gelir. Ref: tıklama ile yeni kapağın hazır
  // olması arasında bu bileşen yeniden çizilmeyebilir; PosterArt değeri geçiş ANINDA okur.
  const directionRef = useRef(1);
  const status = playbackStatus(session, playing);
  const canSkip = clock.durationMs > 0;
  const title = session.title || t('taskbar.medya');

  const skip = (deltaMs) => {
    const percent = skipPercent(clock.positionMs, clock.durationMs, deltaMs);
    if (percent !== null) onSeek?.(session.id, percent);
  };
  const toggle = () => onToggle?.(session);
  const step = (dir) => {
    directionRef.current = dir < 0 ? -1 : 1;
    onStep?.(dir, session);
  };
  apiRef.current = { toggle, step, skip };

  return (
    <section aria-label={t('taskbar.simdi_caliyor')} className={cn('relative flex min-h-0 flex-col', embedded && 'flex-1')}>
      {/* Kapak: genişlikten aspect-ratio ile yükselir (4:3 taban; kare/hafif dikey kapakta biraz daha uzun, en çok ekranın %44'ü),
          oran kapak geçişiyle aynı anda yumuşakça değişir (PosterArt). Tek esnek öğe odur: panel sığmazsa 200 px'e kadar kısalır. */}
      <PosterArt session={session} playing={playing} directionRef={directionRef}>
        {many
          ? <SessionTabs sessions={sessions} activeId={session.id} onSelect={onSelect} onOpenApp={onOpenApp} onToggle={onToggle} onStep={onStep} onSeek={onSeek} />
          : <AppChip session={session} onOpenApp={onOpenApp} />}
        {embedded
          ? !many && <PcChip session={session} />
          : (
            <span className="flex shrink-0 items-center gap-1.5">
              <PcChip session={session} />
              <RouteChip pkg={session.package} className={`shrink-0 px-2.5 ${ART_CHIP}`} tooltipPosition="bottom" tooltipAlign="end" />
            </span>
          )}
      </PosterArt>

      <div data-morph-fade className={cn('relative z-[4] shrink-0', embedded ? '-mt-7 px-4' : '-mt-12 px-5')}>
        <motion.div variants={riseEnter} className="relative">
          <TrackHeadline session={session} status={status} />
          {many && playingCount >= 2 && (
            <button
              type="button"
              onClick={onPauseAll}
              className="absolute -top-[7px] right-0 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 text-[11px] font-semibold text-foreground shadow-xs outline-none transition-[background-color,transform] duration-150 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Pause className="size-3 fill-current" aria-hidden="true" />
              {t('taskbar.tumunu_duraklat')}
            </button>
          )}
        </motion.div>
        <motion.div variants={riseEnter} className={embedded ? 'mt-3' : 'mt-4'}>
          <Scrubber
            size="lg"
            showTimes
            timesLayout="inline"
            label={t('taskbar.title_parca_konumu', { title })}
            percent={clock.percent}
            positionMs={clock.positionMs}
            durationMs={clock.durationMs}
            live={Boolean(playing) && !canSkip}
            onCommit={(percent) => onSeek?.(session.id, percent)}
          />
        </motion.div>
        <motion.div variants={riseEnter} className={embedded ? 'mt-2.5' : 'mt-2'}>
          <Transport
            playing={playing}
            buffering={status === 'buffering'}
            onToggle={toggle}
            onStep={step}
            onSkip={canSkip ? skip : undefined}
          />
        </motion.div>
      </div>
      {embedded && (
        <motion.div variants={riseEnter} className="shrink-0 px-3 pt-3.5">
          <SoundDock session={session} named={many} />
        </motion.div>
      )}
    </section>
  );
}

export const MediaCenter = forwardRef(function MediaCenter({
  sessions = [],
  activeId,
  playing,
  onSelect,
  onToggle,
  onStep,
  onSeek,
  onOpenApp,
  onPauseAll,
  ...motionProps
}, ref) {
  const reduce = useReducedMotion();
  const embedded = useContext(EmbeddedPanel);
  const disconnected = useSystemStore((s) => s.connectionState === 'disconnected');
  const active = sessions.find((session) => session.id === activeId) || sessions[0] || null;
  const others = sessions.filter((session) => session.id !== active?.id);
  const playingCount = sessions.filter((session) => session.is_playing).length;
  const activeArt = active?.art || null;
  const accentUrl = useMemo(() => (activeArt ? getAlbumArtUrl(activeArt) : null), [activeArt]);
  const accent = useArtAccent(accentUrl);
  const apiRef = useRef(null);
  const panelRef = useRef(null);

  const setRefs = useCallback((node) => {
    panelRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  // Açılınca odak panele (kısayollar için); kapanınca odak hâlâ paneldeyse ya da boşa düştüyse önceki öğeye döner.
  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      const focusIsLost = !document.activeElement || document.activeElement === document.body;
      if (focusIsLost && previous?.isConnected && typeof previous.focus === 'function') previous.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event) => {
    if (!active || !apiRef.current) return;
    const action = shortcutFor(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    const api = apiRef.current;
    if (action === 'toggle') api.toggle();
    else if (action === 'next') api.step(1);
    else if (action === 'prev') api.step(-1);
    else if (action === 'forward') api.skip(10_000);
    else if (action === 'back') api.skip(-10_000);
  };

  return (
    <PanelShell
      ref={setRefs}
      {...motionProps}
      role="dialog"
      aria-label={t('taskbar.medya_merkezi')}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-accent={accent ? 'on' : undefined}
      style={accent ? { '--media-accent': accent } : undefined}
      className="media-scope left-4 w-[min(392px,calc(100vw-32px))] origin-bottom-left overflow-hidden border-taskbar-border/80 bg-[color:var(--media-surface)] p-0 shadow-window outline-none backdrop-blur-none bg-none select-none sm:bg-[color:var(--media-surface)]"
    >
      <h2 className="sr-only">{t('taskbar.medya_merkezi')}</h2>
      {/* Panel kaymaz: içerik esnek kapakla ekrana sığar. Kapak en kısa hâlindeyken bile sığmayan çok kısa ekranda son
          çare olarak kayar, ama çubuk gösterilmez. Uzun liste yalnız "Diğer akışlar" içinde kayar. */}
      <div className={cn('no-scrollbar relative flex flex-col overflow-y-auto overscroll-contain', embedded ? 'h-full' : 'max-h-[calc(100vh-82px)]')} data-testid="media-center-body">
        <HelperNote className="m-3 mb-0 shrink-0" />
        {active ? (
          <motion.div variants={stageVariants} initial={reduce ? false : 'hidden'} animate="show" className={cn('flex min-h-0 flex-col', embedded ? 'flex-1 pb-3' : 'pb-5')}>
            <NowPlaying
              session={active}
              sessions={sessions}
              playing={Boolean(playing)}
              apiRef={apiRef}
              onSelect={onSelect}
              onToggle={onToggle}
              onStep={onStep}
              onSeek={onSeek}
              onOpenApp={onOpenApp}
              onPauseAll={onPauseAll}
            />
            {!embedded && others.length > 0 && (
              <motion.div variants={riseEnter} className="mx-5 mt-4 shrink-0 border-t border-foreground/[0.07] pt-3.5">
                <SessionSheet
                  sessions={others}
                  showPauseAll={playingCount >= 2}
                  onSelect={onSelect}
                  onToggle={onToggle}
                  onSeek={onSeek}
                  onStep={onStep}
                  onPauseAll={onPauseAll}
                />
              </motion.div>
            )}
          </motion.div>
        ) : (
          <EmptyStage disconnected={disconnected} />
        )}
      </div>
    </PanelShell>
  );
});

export default MediaCenter;
