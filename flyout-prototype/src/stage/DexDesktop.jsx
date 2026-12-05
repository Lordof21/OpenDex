// Masaüstü modu: tam ekran OpenDeX masaüstü (bugünkü DeX kabuğunun sade bir taklidi). X → masaüstü kapanır,
// uygulamalar telefonda bekler, OpenDeX tepside yaşar (K15 önerisi); ilk seferde Windows bildirimi çıkar.
import { AnimatePresence, motion } from 'framer-motion';
import { LayoutGrid, Minus, X } from 'lucide-react';
import { OpenDexMark } from '../flyout/icons.jsx';
import { useFly } from '../flyout/store.js';
import { AppGlyph } from '../flyout/ui/AppGlyph.jsx';
import { cn } from '../lib/cn.js';
import { appByPkg, PHONE_SCREEN } from '../mock/apps.js';
import { DesktopWindow } from './DesktopWindow.jsx';
import { useViewport } from './useViewport.js';

const TITLE = 32;
const DOCK = 56;

export function DexDesktop() {
  const windows = useFly((s) => s.windows);
  const zOrder = useFly((s) => s.zOrder);
  const focusedId = useFly((s) => s.focusedId);
  const device = useFly((s) => s.device);
  const api = useFly.getState();
  const vp = useViewport();
  const visible = windows.filter((w) => w.location === 'pc' && !w.minimized);
  const docked = windows.filter((w) => w.location === 'pc');
  const bounds = { w: vp.w, h: vp.h - 48 - TITLE - DOCK };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.22, ease: [0, 0, 0, 1] } }}
      exit={{ opacity: 0, scale: 0.985, transition: { duration: 0.16 } }}
      className="fixed inset-x-0 bottom-12 top-0 z-[30] flex flex-col overflow-hidden bg-workspace font-sans text-foreground"
      role="region"
      aria-label="OpenDeX masaüstü"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-frame-border/50 bg-frame pl-3 pr-1" style={{ height: TITLE }}>
        <OpenDexMark className="size-4" />
        <span className="text-[12px] font-semibold">OpenDeX — Masaüstü</span>
        <span className="text-[11.5px] text-muted-foreground">· {device.name}</span>
        <div className="flex-1" />
        <button
          type="button"
          aria-label="Simge durumuna küçült"
          onClick={() => api.showToast('Masaüstü görev çubuğuna küçültülür')}
          className="flex h-[30px] w-10 items-center justify-center text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          <Minus className="size-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          aria-label="Masaüstünü kapat (OpenDeX tepside çalışmaya devam eder)"
          title="Kapat — OpenDeX tepside çalışmaya devam eder"
          onClick={api.closeDesktop}
          className="flex h-[30px] w-10 items-center justify-center text-muted-foreground hover:bg-[oklch(0.62_0.19_27)] hover:text-white"
        >
          <X className="size-4" strokeWidth={1.8} />
        </button>
      </div>

      <div
        className="relative min-h-0 flex-1"
        style={{ backgroundImage: 'radial-gradient(color-mix(in oklab, var(--frame-border) 45%, transparent) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
      >
        {!visible.length && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-muted-foreground/70">
            <OpenDexMark className="size-14" strokeWidth={1.2} />
            <p className="mt-3 text-[13px] font-semibold">Masaüstü boş</p>
            <p className="text-[11.5px]">Alttaki ızgaradan ya da tepsi panelinden bir uygulama aç.</p>
          </div>
        )}
        <AnimatePresence>
          {visible.map((w) => (
            <DesktopWindow key={w.id} win={w} bounds={bounds} z={10 + zOrder.indexOf(w.id) + (w.onTop ? 100 : 0)} />
          ))}
        </AnimatePresence>
      </div>

      <div className="flex shrink-0 items-center justify-center" style={{ height: DOCK }}>
        <div className="flex h-11 items-center gap-1 rounded-[12px] border border-frame-border/50 bg-frame/90 px-1.5 shadow-[0_8px_24px_oklch(0.17_0.018_61/0.14)]">
          <button
            type="button"
            aria-label="Uygulamalar"
            onClick={() => api.openFlyout('tray')}
            className="flex size-9 items-center justify-center rounded-[8px] hover:bg-accent/60"
          >
            <LayoutGrid className="size-[18px]" strokeWidth={1.9} />
          </button>
          {docked.length > 0 && <span className="mx-1 h-6 w-px bg-frame-border/50" />}
          {docked.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => (focusedId === w.id && !w.minimized ? api.minimizeWindow(w.id) : api.focusWindow(w.id))}
              className={cn('relative flex size-9 items-center justify-center rounded-[8px] hover:bg-accent/60', focusedId === w.id && !w.minimized && 'bg-accent/50')}
              aria-label={(appByPkg(w.pkg) ?? PHONE_SCREEN).name}
              title={(appByPkg(w.pkg) ?? PHONE_SCREEN).name}
            >
              <AppGlyph pkg={w.pkg} size={24} />
              <span className={cn('absolute bottom-0.5 h-[3px] rounded-full bg-primary transition-all', focusedId === w.id && !w.minimized ? 'w-3' : 'w-1 opacity-50')} />
            </button>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
