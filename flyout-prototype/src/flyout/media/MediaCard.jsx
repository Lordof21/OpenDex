// Telefon sekmesindeki medya kartı — DeX görev çubuğu kartının (taskbar/MediaWidget.jsx, "≥ lg" düzeni) BİREBİR karşılığı,
// flyout ölçüsünde (56 px, köşe 8 — paneldeki diğer kartlarla aynı):
//   zemin     kapağın bulanık, %25'lik kopyası + yüzey örtüsü + kapağın yanında vurgu ışığı (statik katmanlar)
//   kapak     40 px; çoklu medyada köşesinde oturum sayısı → tık: Medya merkezi
//   orta      ad · (çalarken ekolayzer) sanatçı · ince konum çubuğu (sm; üzerine gelince kalınlaşır, süre balonu)
//   denetim   önceki / oynat / sonraki — önceki/sonraki YALNIZ kartın üzerine gelince ya da odakta görünür (DeX gibi)
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { useFly } from '../store.js';
import { stageSession } from './mediaModel.js';
import { coverBackground, Equalizer, MediaArt, mediaScopeProps, Scrubber } from './parts.jsx';

const REVEAL = 'opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-hover/media:opacity-100 group-focus-within/media:opacity-100';
const STEP = cn(
  'fly-focus flex size-7 shrink-0 items-center justify-center rounded-full text-foreground/70 hover:bg-foreground/10 hover:text-foreground',
  REVEAL,
);

export function MediaCard() {
  const sessions = useFly((s) => s.media.sessions);
  const activeId = useFly((s) => s.media.activeId);
  const api = useFly.getState();
  const session = stageSession(sessions, activeId);
  if (!session) return null;
  const count = sessions.length;
  const open = () => api.setPhoneView('media');
  const openLabel = `${session.title} — ${session.artist}. Medya merkezini aç`;

  return (
    <section aria-labelledby="fly-now" className="shrink-0">
      <h3 id="fly-now" className="section-label mb-2 h-3">
        Şimdi çalıyor
      </h3>
      <div
        role="group"
        aria-label="Medya oynatıcı"
        {...mediaScopeProps(session)}
        className="media-scope group/media relative flex h-14 select-none items-center gap-2.5 rounded-[8px] border border-border/60 pl-2 pr-1.5"
      >
        <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden="true">
          <span className="absolute inset-0 scale-150 opacity-25 blur-xl saturate-150" style={{ background: coverBackground(session.hue) }} />
          <span className="absolute inset-0 bg-flyout-card/60" />
          <span className="absolute inset-0 bg-[radial-gradient(120px_60px_at_28px_50%,var(--media-ink-faint),transparent)]" />
        </span>

        <button
          type="button"
          onClick={open}
          aria-label={openLabel}
          aria-haspopup="dialog"
          title="Medya merkezi"
          className="fly-focus relative z-10 grid size-10 shrink-0 place-items-center rounded-[8px]"
        >
          <MediaArt session={session} size={40} paused={!session.playing} className="rounded-[8px] shadow-md" />
          {count > 1 && (
            <span
              className="absolute -right-1 -top-1 z-20 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-primary px-[3px] text-[9px] font-bold leading-none text-primary-foreground ring-2 ring-flyout"
              title={`${count} aktif medya oturumu`}
            >
              {count}
            </span>
          )}
        </button>

        <span className="relative z-10 flex min-w-0 flex-1 flex-col gap-1">
          <button
            type="button"
            onClick={open}
            aria-label={openLabel}
            title={`${session.title} — ${session.artist}`}
            className="fly-focus flex min-w-0 flex-col items-start rounded-sm text-left"
          >
            <span className="w-full truncate text-[12.5px] font-semibold leading-4">{session.title}</span>
            <span className="flex w-full min-w-0 items-center gap-1 text-[11px] leading-[14px] text-muted-foreground">
              {session.playing && <Equalizer playing bars={3} className="h-2 shrink-0" />}
              <span className="truncate">{session.artist}</span>
            </span>
          </button>
          <Scrubber session={session} size="sm" label={`${session.title} — parça konumu`} />
        </span>

        <div className="relative z-10 flex shrink-0 items-center gap-0.5">
          <button type="button" className={STEP} onClick={() => api.mediaStep(session.id, -1)} aria-label="Önceki parça" title="Önceki parça">
            <SkipBack className="size-3 fill-current" />
          </button>
          <button
            type="button"
            onClick={() => api.mediaToggle(session.id)}
            aria-label={session.playing ? 'Duraklat' : 'Oynat'}
            title={session.playing ? 'Duraklat' : 'Oynat'}
            className="fly-focus grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background shadow-sm transition-transform duration-150 hover:scale-105 active:scale-95"
          >
            {session.playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 translate-x-[1px] fill-current" />}
          </button>
          <button type="button" className={STEP} onClick={() => api.mediaStep(session.id, 1)} aria-label="Sonraki parça" title="Sonraki parça">
            <SkipForward className="size-3 fill-current" />
          </button>
        </div>
      </div>
    </section>
  );
}
