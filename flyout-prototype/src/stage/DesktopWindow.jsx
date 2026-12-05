// Telefon uygulamasının PC penceresi (Pencere modunda Windows masaüstünde, Masaüstü modunda DeX içinde).
// Sahnenin parçası: panelin etkilerini görünür kılar (aç, öne getir, telefona aktar, kapat, ekran görüntüsü, kopma).
import { motion } from 'framer-motion';
import { Loader2, Minus, Pin, Smartphone, X } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '../lib/cn.js';
import { APPS, appByPkg, PHONE_SCREEN } from '../mock/apps.js';
import { useFly } from '../flyout/store.js';
import { AppGlyph } from '../flyout/ui/AppGlyph.jsx';
import { TRACKS } from '../mock/device.js';

const TITLE = 30;

export function DesktopWindow({ win, bounds, z }) {
  const focusedId = useFly((s) => s.focusedId);
  const moving = useFly((s) => s.moving[win.id]);
  const flash = useFly((s) => s.flash === win.id);
  const lost = useFly((s) => s.conn === 'lost');
  const api = useFly.getState();
  const drag = useRef(null);
  const app = appByPkg(win.pkg) ?? PHONE_SCREEN;
  const focused = focusedId === win.id;

  const onPointerDown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    drag.current = { x: e.clientX - win.pos.x, y: e.clientY - win.pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    const x = Math.max(-win.size.w + 120, Math.min(bounds.w - 120, e.clientX - drag.current.x));
    const y = Math.max(0, Math.min(bounds.h - TITLE, e.clientY - drag.current.y));
    api.dragWindow(win.id, { x, y });
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <motion.div
      role="dialog"
      aria-label={`${app.name} (telefon uygulaması)`}
      initial={{ opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.2, ease: [0, 0, 0, 1] } }}
      exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.14 } }}
      onPointerDownCapture={() => !focused && api.focusWindow(win.id)}
      style={{ left: win.pos.x, top: win.pos.y, width: win.size.w, height: win.size.h + TITLE, zIndex: z }}
      className={cn(
        'absolute flex flex-col overflow-hidden rounded-window border bg-frame font-sans text-foreground',
        focused
          ? 'border-frame-border/80 shadow-[0_28px_70px_oklch(0.17_0.018_61/0.3),0_4px_14px_oklch(0.17_0.018_61/0.16)]'
          : 'border-frame-border/50 shadow-[0_14px_40px_oklch(0.17_0.018_61/0.18)]',
      )}
    >
      <div
        className="flex shrink-0 cursor-default select-none items-center gap-2 border-b border-frame-border/40 pl-2.5 pr-1"
        style={{ height: TITLE }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <AppGlyph pkg={win.pkg} size={16} />
        <span className={cn('min-w-0 flex-1 truncate text-[12px] font-semibold', !focused && 'text-muted-foreground')}>
          {moving ? (moving === 'phone' ? 'Telefona aktarılıyor…' : 'Bilgisayara alınıyor…') : app.name}
        </span>
        {win.onTop && <Pin className="size-3.5 text-muted-foreground" strokeWidth={2} aria-label="Üstte tutuluyor" />}
        <TitleBtn label="Telefona aktar" onClick={() => api.moveWindow(win.id, 'phone')} disabled={Boolean(moving)}>
          <Smartphone className="size-[14px]" strokeWidth={1.9} />
        </TitleBtn>
        <TitleBtn label="Simge durumuna küçült" onClick={() => api.minimizeWindow(win.id)}>
          <Minus className="size-[14px]" strokeWidth={2} />
        </TitleBtn>
        <TitleBtn label="Kapat (telefonda bekler)" danger onClick={() => api.closeWindow(win.id)}>
          <X className="size-[14px]" strokeWidth={2} />
        </TitleBtn>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AppScreen pkg={win.pkg} playing={win.playing} />
        {(moving || lost) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white backdrop-blur-[2px]">
            <Loader2 className="size-6 animate-spin" strokeWidth={2} />
            <span className="text-[12px] font-semibold">{lost ? 'Yeniden bağlanıyor…' : moving === 'phone' ? 'Telefona aktarılıyor…' : 'Bilgisayara alınıyor…'}</span>
          </div>
        )}
        {flash && (
          <motion.div className="pointer-events-none absolute inset-0 bg-white" initial={{ opacity: 0.85 }} animate={{ opacity: 0 }} transition={{ duration: 0.36 }} />
        )}
      </div>
    </motion.div>
  );
}

function TitleBtn({ label, children, danger, ...rest }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cn(
        'flex size-[26px] items-center justify-center rounded-[5px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40',
        danger ? 'hover:bg-[oklch(0.62_0.19_27)] hover:text-white' : 'hover:bg-accent/70',
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ── Sahte uygulama ekranları ─────────────────────────────────────────────────────────────────────────────────
function AppScreen({ pkg, playing }) {
  if (pkg === 'com.android.chrome') return <ChromeScreen />;
  if (pkg === 'com.google.android.apps.youtube.music') return <MusicScreen playing={playing} />;
  if (pkg === 'com.whatsapp') return <ChatScreen />;
  if (pkg === PHONE_SCREEN.pkg) return <HomeScreen />;
  return <GenericScreen pkg={pkg} />;
}

function ChromeScreen() {
  return (
    <div className="flex h-full flex-col bg-white text-[#202124]">
      <div className="flex items-center gap-2 border-b border-black/10 bg-[#f1f3f4] px-3 py-2">
        <div className="flex h-7 flex-1 items-center rounded-full bg-white px-3 text-[11.5px] text-[#5f6368] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]">haberler.example/teknoloji</div>
      </div>
      <div className="flex min-h-0 flex-1 gap-4 p-4">
        <div className="flex-1 space-y-2">
          <div className="h-[118px] rounded-[6px] bg-gradient-to-br from-[#c9d8f0] to-[#7ea2d8]" />
          <p className="text-[15px] font-bold leading-5">Telefonundaki uygulamalar artık Windows pencerelerinde</p>
          <div className="h-2 w-11/12 rounded bg-black/10" />
          <div className="h-2 w-9/12 rounded bg-black/10" />
          <div className="h-2 w-10/12 rounded bg-black/10" />
        </div>
        <div className="w-[150px] space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-14 rounded-[5px] bg-black/[0.07]" />
              <div className="h-2 w-10/12 rounded bg-black/10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function MusicScreen({ playing }) {
  const track = TRACKS[0];
  return (
    <div className="flex h-full flex-col items-center bg-[#030303] px-5 pt-8 text-white">
      <div
        className="aspect-square w-full max-w-[220px] rounded-[8px]"
        style={{ background: `linear-gradient(135deg, oklch(0.78 0.11 ${track.hue}), oklch(0.42 0.1 ${track.hue + 40}))` }}
      />
      <p className="mt-5 w-full text-[16px] font-bold">{track.title}</p>
      <p className="w-full text-[12px] text-white/60">{track.artist}</p>
      <div className="mt-4 h-1 w-full rounded-full bg-white/20">
        <motion.div
          className="h-1 rounded-full bg-white"
          initial={{ width: '32%' }}
          animate={playing ? { width: ['32%', '60%'] } : {}}
          transition={{ duration: 60, ease: 'linear' }}
        />
      </div>
    </div>
  );
}

function ChatScreen() {
  const chats = [
    ['Annem', 'Akşama geliyor musun?', '14:21'],
    ['Proje ekibi', 'Toplantı 15:00’te', '13:58'],
    ['Ece', 'Fotoğrafları attım', '12:40'],
    ['Mert', 'Tamamdır 👍', 'Dün'],
    ['Site yönetimi', 'Aidat hatırlatması', 'Dün'],
  ];
  return (
    <div className="flex h-full flex-col bg-white text-[#111b21]">
      <div className="bg-[#008069] px-4 pb-3 pt-4 text-[16px] font-bold text-white">WhatsApp</div>
      {chats.map(([name, msg, time], i) => (
        <div key={name} className="flex items-center gap-3 border-b border-black/5 px-3 py-2.5">
          <span className="size-9 shrink-0 rounded-full" style={{ background: `oklch(0.8 0.08 ${i * 67})` }} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold">{name}</span>
            <span className="block truncate text-[11.5px] text-black/55">{msg}</span>
          </span>
          <span className="text-[10.5px] text-black/45">{time}</span>
        </div>
      ))}
    </div>
  );
}

function HomeScreen() {
  const apps = APPS.slice(0, 16);
  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#3b4a6b] via-[#5b6f94] to-[#c7a991] px-4 pt-8 text-white">
      <p className="text-center text-[38px] font-light leading-none tabular-nums">
        {new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
      </p>
      <p className="mt-1 text-center text-[11px] text-white/80">{new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <div className="mt-auto grid grid-cols-4 gap-x-2 gap-y-3 pb-6">
        {apps.map((a) => (
          <div key={a.pkg} className="flex flex-col items-center gap-1">
            <AppGlyph app={a} size={36} />
            <span className="w-full truncate text-center text-[9.5px] text-white/90">{a.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function GenericScreen({ pkg }) {
  const app = appByPkg(pkg) ?? PHONE_SCREEN;
  const tint = app.glyph.bg && app.glyph.bg !== '#ffffff' ? app.glyph.bg : app.glyph.fg ?? '#5f6368';
  return (
    <div className="flex h-full flex-col bg-white text-[#202124]">
      <div className="flex items-center gap-2.5 px-4 py-3 text-white" style={{ background: tint }}>
        <AppGlyph pkg={pkg} size={22} />
        <span className="text-[14px] font-bold">{app.name}</span>
      </div>
      <div className="space-y-3 p-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="size-10 shrink-0 rounded-[8px] bg-black/[0.07]" />
            <span className="flex-1 space-y-1.5">
              <span className="block h-2.5 w-8/12 rounded bg-black/12" />
              <span className="block h-2 w-10/12 rounded bg-black/[0.07]" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
