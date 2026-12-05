// Prototipin sahnesi: sahte Windows 11 masaüstü + görev çubuğu + OpenDeX tepsi paneli. Panelin kendisi src/flyout/ altında.
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn.js';
import { Flyout } from '../flyout/Flyout.jsx';
import { OpenDexMark } from '../flyout/icons.jsx';
import { useFly } from '../flyout/store.js';
import { DesktopWindow } from './DesktopWindow.jsx';
import { DexDesktop } from './DexDesktop.jsx';
import { ProtoControls } from './ProtoControls.jsx';
import { Taskbar } from './Taskbar.jsx';
import { useViewport } from './useViewport.js';
import { WinToast } from './WinToast.jsx';

const WALLPAPER = {
  light: [
    'radial-gradient(60% 55% at 50% 108%, #0f4fc4 0%, #2f74e0 32%, transparent 70%)',
    'radial-gradient(38% 46% at 36% 84%, #5aa2f5 0%, transparent 70%)',
    'radial-gradient(38% 46% at 64% 84%, #4b93ee 0%, transparent 70%)',
    'radial-gradient(70% 60% at 50% 0%, #f3f8ff 0%, transparent 70%)',
    'linear-gradient(180deg, #e4eefb 0%, #b9d5f6 55%, #7fb0ee 100%)',
  ].join(','),
  dark: [
    'radial-gradient(60% 55% at 50% 108%, #1747a8 0%, #173a86 34%, transparent 70%)',
    'radial-gradient(38% 46% at 36% 86%, #24589f 0%, transparent 70%)',
    'radial-gradient(38% 46% at 64% 86%, #1f4d93 0%, transparent 70%)',
    'linear-gradient(180deg, #070b14 0%, #0b1730 55%, #10244b 100%)',
  ].join(','),
};

export function Stage() {
  const theme = useFly((s) => s.theme);
  const reducedMotion = useFly((s) => s.reducedMotion);
  const desktop = useFly((s) => s.mode === 'desktop' && s.conn === 'connected');
  const trayRef = useRef(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Genel kısayol (gerçek üründe K9 ile seçilecek; prototipte Ctrl+Alt+O).
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        useFly.getState().toggleFlyout('shortcut');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <main className="relative h-full w-full overflow-hidden" style={{ background: WALLPAPER[theme] }}>
        <DesktopIcons />
        {!desktop && <WindowLayer />}
        <AnimatePresence>{desktop && <DexDesktop key="dex" />}</AnimatePresence>
        <ProtoControls />
        <Taskbar ref={trayRef} />
        <Flyout anchorRef={trayRef} />
        <WinToast />
      </main>
    </MotionConfig>
  );
}

function WindowLayer() {
  const windows = useFly((s) => s.windows);
  const zOrder = useFly((s) => s.zOrder);
  const vp = useViewport();
  const visible = windows.filter((w) => w.location === 'pc' && !w.minimized);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-12 top-0 z-[20] [&>*]:pointer-events-auto">
      <AnimatePresence>
        {visible.map((w) => (
          <DesktopWindow key={w.id} win={w} bounds={{ w: vp.w, h: vp.h - 48 }} z={10 + zOrder.indexOf(w.id) + (w.onTop ? 100 : 0)} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function DesktopIcons() {
  const quit = useFly((s) => s.quit);
  const [selected, setSelected] = useState(null);
  const api = useFly.getState();
  const icons = [
    { id: 'bin', label: 'Geri Dönüşüm Kutusu', icon: <Trash2 className="size-8 text-white drop-shadow" strokeWidth={1.4} />, onOpen: () => {} },
    {
      id: 'opendex',
      label: 'OpenDeX',
      icon: (
        <span className="flex size-10 items-center justify-center rounded-[10px] bg-[#fbfaf8] text-[#282019] shadow-md">
          <OpenDexMark className="size-6" />
        </span>
      ),
      onOpen: () => (quit ? api.relaunch() : api.openFlyout('tray')),
    },
  ];
  return (
    <div className="fixed left-3 top-3 z-[5] flex w-[84px] flex-col gap-2 font-win">
      {icons.map((ic) => (
        <button
          key={ic.id}
          type="button"
          onClick={() => setSelected(ic.id)}
          onDoubleClick={ic.onOpen}
          onKeyDown={(e) => e.key === 'Enter' && ic.onOpen()}
          title={ic.id === 'opendex' && quit ? 'OpenDeX kapalı — çift tıkla, yeniden başlat' : ic.label}
          className={cn(
            'flex flex-col items-center gap-1 rounded-[4px] border border-transparent px-1 py-2 outline-none',
            selected === ic.id ? 'border-white/40 bg-white/25' : 'hover:bg-white/15',
          )}
        >
          {ic.icon}
          <span className="text-center text-[11.5px] leading-[14px] text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">{ic.label}</span>
        </button>
      ))}
    </div>
  );
}
