// Medya merkezi — DeX "Afiş"in (taskbar/media-center/MediaCenter.jsx) dili ve parçaları, flyout DÜZENİYLE (kullanıcı kararı):
// kapak kenardan kenara DEĞİL, solda kare; diğer akışlar KAYDIRMADAN görünür. Görünüm sekme gövdesini doldurur, zemini
// kapaktan renk alır (--media-surface). KAYDIRMASIZ bütçe (gövde 461 px):
//   başlık    ‹ geri · "Medya"                                                                                    44
//   sahne     kapak 112 (vurgu ışıması, Ken Burns, duraklayınca kararır, yönlü geçiş + ışık süpürmesi) ·
//             durum (ekolayzer · ÇALIYOR) · Instrument Serif ad (3 boy) · sanatçı — albüm · uygulama ↗ · ses yolu       112
//   zaman     süreler iki yanda (toplam ⇄ kalan), lg kaydırıcı                                                     16 + 28
//   denetim   ⟲10 · önceki · OYNAT · sonraki · 10⟳ (32 · 40 · 52 · 40 · 32)                                          4 + 52
//   akışlar   DİĞER AKIŞLAR · N · Tümünü duraklat; 56 px satırlar, 2 satır kaydırmasız (üçüncüden sonrası kendi
//             içinde kayar). Üzerine gelince ad yükselir, alt satır söner, yerine konum çubuğu gelir (DeX gibi).    25 + 32 + 116
// Klavye: K/Boşluk · J/L ∓10 sn · N/P · Esc geri. Açılınca odak geri düğmesinde (kısayollar hemen çalışır).
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, ChevronLeft, Music2, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '../../lib/cn.js';
import { appName } from '../../mock/apps.js';
import { useFly } from '../store.js';
import { AppGlyph } from '../ui/AppGlyph.jsx';
import { IconButton } from '../ui/controls.jsx';
import { artEnter, artSlide, headlineSwap, riseEnter, stageVariants } from './choreography.js';
import { playbackStatus, positionOf, shortcutFor, skipPercent, stageSession, STATUS_LABEL, titleScale } from './mediaModel.js';
import { coverBackground, Equalizer, MediaArt, mediaScopeProps, PlayPauseGlyph, RouteChip, Scrubber, useSessionClock } from './parts.jsx';

const SKIP_MS = 10_000;
const CHIP = 'h-6 bg-foreground/[0.07] text-foreground/85 hover:bg-foreground/[0.12]';
const TITLE_SIZE = { lg: 'text-[24px] leading-[26px]', md: 'text-[20px] leading-[23px]', sm: 'text-[17px] leading-[20px]' };
const ROW_PX = 56;
const LIST_MAX_PX = ROW_PX * 2 + 4; // 2 satır kaydırmasız

export function MediaView() {
  const sessions = useFly((s) => s.media.sessions);
  const activeId = useFly((s) => s.media.activeId);
  const api = useFly.getState();
  const reduce = useReducedMotion();
  const backRef = useRef(null);
  const dirRef = useRef(1);
  const session = stageSession(sessions, activeId);

  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);

  const back = () => api.setPhoneView(null);
  if (!session) return <EmptyStage backRef={backRef} onBack={back} />;

  const others = sessions.filter((m) => m.id !== session.id);
  const playingCount = sessions.filter((m) => m.playing).length;
  const step = (dir, id = session.id) => {
    dirRef.current = dir < 0 ? -1 : 1;
    api.mediaStep(id, dir);
  };
  const skip = (delta) => {
    const pct = skipPercent(positionOf(session, Date.now()), session.durationMs, delta);
    if (pct != null) api.mediaSeek(session.id, (pct / 100) * session.durationMs);
  };
  const select = (id) => {
    dirRef.current = 1;
    api.mediaSelect(id);
  };
  const onKeyDown = (event) => {
    const action = shortcutFor(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'toggle') api.mediaToggle(session.id);
    else if (action === 'next') step(1);
    else if (action === 'prev') step(-1);
    else skip(action === 'forward' ? SKIP_MS : -SKIP_MS);
  };

  return (
    <div
      {...mediaScopeProps(session)}
      onKeyDown={onKeyDown}
      role="region"
      aria-label="Medya merkezi"
      className="media-scope flex h-full select-none flex-col bg-[color:var(--media-surface)] transition-colors duration-300"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <IconButton ref={backRef} label="Geri (Esc)" onClick={back}>
          <ChevronLeft className="size-[18px]" strokeWidth={2.2} />
        </IconButton>
        <h3 className="text-[13px] font-semibold">Medya</h3>
      </div>

      <motion.div variants={stageVariants} initial={reduce ? false : 'hidden'} animate="show" className="flex min-h-0 flex-1 flex-col px-4 pb-3 pt-1">
        <section aria-label="Şimdi çalıyor" className="flex h-28 shrink-0 gap-3.5">
          <Cover session={session} dirRef={dirRef} />
          <motion.div variants={riseEnter} className="flex min-w-0 flex-1 flex-col">
            <TrackHeadline session={session} />
            <div className="mt-auto flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => api.openApp(session.pkg, 'pc')}
                title={`${appName(session.pkg)} uygulamasına git`}
                aria-label={`${appName(session.pkg)} uygulamasını aç`}
                className={cn(
                  'group/app inline-flex min-w-0 items-center gap-1 rounded-full pl-[3px] pr-2 text-[11px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  CHIP,
                )}
              >
                <AppGlyph pkg={session.pkg} size={18} className="[&>span]:!rounded-full" />
                <span className="truncate">{appName(session.pkg)}</span>
                <ArrowUpRight className="size-3 shrink-0 opacity-60 transition-transform duration-150 group-hover/app:-translate-y-px group-hover/app:translate-x-px" />
              </button>
              <RouteChip session={session} className={cn('shrink-0 px-2', CHIP)} />
            </div>
          </motion.div>
        </section>

        <motion.div variants={riseEnter} className="mt-4 shrink-0">
          <Scrubber session={session} size="lg" showTimes label={`${session.title} — parça konumu`} />
        </motion.div>
        <motion.div variants={riseEnter} className="mt-1 shrink-0">
          <Transport session={session} onStep={step} onSkip={skip} />
        </motion.div>

        {others.length > 0 && (
          <motion.div variants={riseEnter} className="mt-3 shrink-0 border-t border-foreground/[0.07] pt-3">
            <SessionSheet sessions={others} showPauseAll={playingCount >= 2} onSelect={select} />
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}

// ── Kapak (kare, 112 px) ──────────────────────────────────────────────────────────────────────────────────────────
// DeX PosterArt'ın davranışları: çalarken Ken Burns · duraklayınca kararma · parça değişince yeni kapak yönünden kayar,
// üstünden ışık süpürmesi geçer. Arkasında kapak renginden yumuşak ışık (--media-glow).
function Cover({ session, dirRef }) {
  const reduce = useReducedMotion();
  const key = `${session.id}:${session.queueIndex}`;
  const seq = useRef({ key, n: 1 });
  if (seq.current.key !== key) seq.current = { key, n: seq.current.n + 1 };
  const dir = dirRef.current;
  const slide = artSlide(reduce);
  return (
    <motion.div
      variants={artEnter}
      className="relative size-28 shrink-0 overflow-hidden rounded-[12px] ring-1 ring-foreground/10"
      style={{ boxShadow: '0 14px 30px -12px var(--media-glow)' }}
      data-testid="media-cover"
    >
      <AnimatePresence initial={false} custom={dir}>
        <motion.div key={key} custom={dir} variants={slide} initial="enter" animate="center" exit="exit" className="absolute inset-0">
          <span className="media-kenburns absolute inset-0" data-running={session.playing && !reduce ? 'true' : 'false'}>
            <span className="absolute inset-0" style={{ background: coverBackground(session.hue) }} />
          </span>
        </motion.div>
      </AnimatePresence>
      {seq.current.n > 1 && !reduce && (
        <motion.span
          key={`sweep:${seq.current.n}`}
          initial={{ x: `${130 * dir}%`, opacity: 0 }}
          animate={{ x: `${-130 * dir}%`, opacity: [0, 0.5, 0] }}
          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
          className="pointer-events-none absolute inset-y-0 left-0 z-[2] w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent"
          aria-hidden="true"
        />
      )}
      <span
        className={cn(
          'pointer-events-none absolute inset-0 z-[2] bg-scrim transition-opacity duration-300 ease-out',
          session.playing ? 'opacity-0' : 'opacity-[0.22]',
        )}
        aria-hidden="true"
      />
    </motion.div>
  );
}

// ── Başlık ────────────────────────────────────────────────────────────────────────────────────────────────────────
function TrackHeadline({ session }) {
  const reduce = useReducedMotion();
  const status = playbackStatus(session);
  const album = session.album && session.album.toLocaleLowerCase('tr') !== session.artist.toLocaleLowerCase('tr') ? session.album : '';
  return (
    <div className="relative min-w-0">
      <p className="flex h-3.5 items-center gap-2 text-[10.5px] font-semibold uppercase leading-none tracking-[0.14em] text-foreground/60" data-status={status}>
        {status === 'playing' && <Equalizer playing bars={3} className="h-2.5" />}
        {status === 'paused' && <Pause className="size-2.5 fill-current" aria-hidden="true" />}
        <span>{STATUS_LABEL[status]}</span>
      </p>
      <div className="relative mt-1.5">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={`${session.id}:${session.queueIndex}`} {...headlineSwap(reduce)} aria-live="polite">
            <h3
              className={cn('line-clamp-2 text-balance font-display tracking-[-0.01em] text-foreground', TITLE_SIZE[titleScale(session.title)])}
              title={session.title}
            >
              {session.title}
            </h3>
            <p className="mt-0.5 truncate text-[12px] leading-[16px]" title={album ? `${session.artist} — ${album}` : session.artist}>
              <span className="font-semibold text-foreground/80">{session.artist}</span>
              {album && <span className="text-muted-foreground"> — {album}</span>}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// ── Denetim ───────────────────────────────────────────────────────────────────────────────────────────────────────
const ROUND =
  'grid shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-[transform,background-color,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring';

function Transport({ session, onStep, onSkip }) {
  const api = useFly.getState();
  const api10 = session.durationMs > 0;
  const label = session.playing ? 'Duraklat' : 'Oynat';
  return (
    <div className="flex items-center justify-center gap-2" role="group" aria-label="Oynatma denetimi">
      {api10 && <SkipButton dir={-1} onClick={() => onSkip(-SKIP_MS)} />}
      <StepButton dir={-1} onClick={() => onStep(-1)} />
      <span className="relative grid place-items-center">
        {session.buffering && (
          <span
            className="pointer-events-none absolute -inset-[5px] animate-spin rounded-full border-2 border-[var(--media-ink-faint)] border-t-[var(--media-ink)]"
            aria-hidden="true"
          />
        )}
        <button
          type="button"
          onClick={() => api.mediaToggle(session.id)}
          aria-label={label}
          title={`${label} (K)`}
          data-playing={session.playing ? 'true' : 'false'}
          className={cn(
            ROUND,
            'size-[52px] bg-[var(--media-ink)] text-[var(--media-on-ink)] shadow-[0_12px_26px_-12px_var(--media-ink)]',
            'hover:scale-[1.04] active:scale-[0.94] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--media-surface)]',
          )}
        >
          <PlayPauseGlyph playing={session.playing} className="size-[23px]" />
        </button>
      </span>
      <StepButton dir={1} onClick={() => onStep(1)} />
      {api10 && <SkipButton dir={1} onClick={() => onSkip(SKIP_MS)} />}
    </div>
  );
}

function SkipButton({ dir, onClick }) {
  const Icon = dir < 0 ? RotateCcw : RotateCw;
  const label = dir < 0 ? '10 saniye geri' : '10 saniye ileri';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={`${label} (${dir < 0 ? 'J' : 'L'})`}
      className={cn(ROUND, 'size-8 text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground active:scale-[0.92]')}
    >
      <span className="relative grid place-items-center">
        <Icon className="size-[18px]" strokeWidth={1.75} />
        <span className="absolute pt-px text-[6.5px] font-extrabold leading-none">10</span>
      </span>
    </button>
  );
}

function StepButton({ dir, onClick }) {
  const label = dir < 0 ? 'Önceki parça' : 'Sonraki parça';
  const Icon = dir < 0 ? SkipBack : SkipForward;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={`${label} (${dir < 0 ? 'P' : 'N'})`}
      className={cn(
        ROUND,
        'size-10 text-foreground/85 hover:bg-foreground/[0.07] hover:text-foreground active:scale-[0.94]',
        dir < 0 ? 'active:-translate-x-0.5' : 'active:translate-x-0.5',
      )}
    >
      <Icon className="size-5 fill-current" strokeWidth={1.75} />
    </button>
  );
}

// ── Diğer akışlar (DeX media-center/SessionSheet.jsx) ──────────────────────────────────────────────────────────────
const RING_R = 14;
const RING_C = 2 * Math.PI * RING_R;

function SessionSheet({ sessions, showPauseAll, onSelect }) {
  const api = useFly.getState();
  return (
    <section aria-label="Diğer aktif akışlar">
      <div className="flex h-6 items-center justify-between">
        <h3 className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-foreground/60">
          Diğer akışlar
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-foreground/[0.08] px-1 text-[9.5px] tracking-normal text-foreground/70">
            {sessions.length}
          </span>
        </h3>
        {showPauseAll && (
          <button
            type="button"
            onClick={api.mediaPauseAll}
            className="-mr-2 inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2 text-[11.5px] font-semibold text-foreground/70 outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Pause className="size-3 fill-current" />
            Tümünü duraklat
          </button>
        )}
      </div>
      <ul
        className="fly-scroll -mx-1.5 mt-2 flex flex-col gap-1 overflow-y-auto overscroll-contain"
        style={{ maxHeight: LIST_MAX_PX }}
        aria-label="Diğer akışlar"
      >
        {sessions.map((m) => (
          <li key={m.id} className="shrink-0 list-none">
            <SessionRow session={m} onSelect={onSelect} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SessionRow({ session, onSelect }) {
  const api = useFly.getState();
  const { percent } = useSessionClock(session);
  const playing = session.playing;
  const label = playing ? 'Duraklat' : 'Oynat';
  return (
    <div
      className={cn(
        'media-row group/row relative flex h-14 items-center gap-2 rounded-xl pl-1.5 pr-1.5 transition-colors duration-150',
        playing ? 'bg-[var(--media-ink-faint)]' : 'hover:bg-foreground/[0.05]',
      )}
      data-playing={playing ? 'true' : 'false'}
    >
      <button
        type="button"
        onClick={() => onSelect(session.id)}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${session.title}, ${session.artist}. Ana oynatıcıya taşı`}
        title="Ana oynatıcıya taşı"
      >
        <MediaArt
          session={session}
          size={44}
          paused={!playing}
          className="rounded-[10px] shadow-sm transition-transform duration-150 ease-out group-active/row:scale-[0.96]"
        >
          {playing && (
            <span className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-scrim/70 to-transparent pb-1 pt-3" aria-hidden="true">
              <Equalizer tone="light" bars={3} playing className="h-2" />
            </span>
          )}
        </MediaArt>
        {/* İki katman: dinlenirken ad + "sanatçı · uygulama"; üzerine gelince ad 4 px yükselir, alt satır söner, kaydırıcı gelir. */}
        <span className="relative h-full min-w-0 flex-1">
          <span className="media-row-title absolute inset-x-0 top-[11px] block truncate text-[13px] font-semibold leading-[17px] text-foreground">
            {session.title}
          </span>
          <span className="media-row-sub absolute inset-x-0 top-[30px] block truncate text-[11.5px] leading-[15px] text-muted-foreground">
            {session.artist} · {appName(session.pkg)}
          </span>
        </span>
      </button>

      {/* Sol kenar = iç boşluk 6 + kapak 44 + aralık 12 = 62 px; sağ = oynat 36 + aralık 8 + iç boşluk 6 = 50 px. */}
      <div className="media-row-scrub absolute left-[62px] right-[50px] top-[28px]">
        <Scrubber session={session} size="sm" showTimes className="gap-2 text-[10px] leading-[16px]" label={`${session.title} — parça konumu`} />
      </div>

      <button
        type="button"
        onClick={() => api.mediaToggle(session.id)}
        aria-label={label}
        title={label}
        className="relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-150 ease-out hover:scale-105 active:scale-[0.92] focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg viewBox="0 0 36 36" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
          <circle cx="18" cy="18" r={RING_R} fill="none" strokeWidth="2" className="stroke-foreground/[0.12]" />
          <circle
            cx="18"
            cy="18"
            r={RING_R}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            className="stroke-[var(--media-ink)] transition-[stroke-dashoffset] duration-[250ms] ease-linear"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - Math.min(100, Math.max(0, percent)) / 100)}
          />
        </svg>
        <span
          className={cn(
            'grid size-6 place-items-center rounded-full',
            playing ? 'bg-[var(--media-ink)] text-[var(--media-on-ink)]' : 'bg-foreground/[0.08] text-foreground',
          )}
        >
          {playing ? <Pause className="size-3 fill-current" /> : <Play className="ml-px size-3 fill-current" />}
        </span>
      </button>
    </div>
  );
}

// ── Boş sahne (DeX media-center/EmptyStage.jsx) ───────────────────────────────────────────────────────────────────
function EmptyStage({ backRef, onBack }) {
  return (
    <div className="media-scope relative flex h-full flex-col items-center bg-[color:var(--media-surface)] px-8 pt-14 text-center">
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        aria-label="Geri"
        className="absolute left-3 top-3 grid size-7 place-items-center rounded-full bg-foreground/[0.07] text-foreground outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="size-4" strokeWidth={2.4} />
      </button>
      <span className="grid size-16 place-items-center rounded-[20px] bg-[var(--media-ink-faint)] ring-1 ring-foreground/[0.06]" aria-hidden="true">
        <Music2 className="size-7 text-[var(--media-ink)]" strokeWidth={1.6} />
      </span>
      <p className="mt-6 font-display text-[28px] italic leading-[32px] tracking-[-0.01em] text-foreground">Aktif medya yok</p>
      <p className="mt-2 max-w-[264px] text-[12.5px] leading-[19px] text-muted-foreground">
        Telefonunuzda Spotify, YouTube ya da başka bir uygulamada bir şey çalınca burada görünür.
      </p>
    </div>
  );
}
