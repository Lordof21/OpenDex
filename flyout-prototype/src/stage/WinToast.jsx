// Windows bildirimi (toast) — OpenDeX kimliğiyle. Sahnede yalnız "arka planda çalışıyor" gibi uygulama-düzeyi mesajlar için.
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useEffect } from 'react';
import { OpenDexMark } from '../flyout/icons.jsx';
import { useFly } from '../flyout/store.js';

export function WinToast() {
  const toast = useFly((s) => s.winToast);
  const api = useFly.getState();
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => api.clearWinToast(toast.id), 8000);
    return () => clearTimeout(t);
  }, [toast, api]);

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          role="alert"
          initial={{ opacity: 0, x: 40 }}
          animate={{ opacity: 1, x: 0, transition: { duration: 0.25, ease: [0, 0, 0, 1] } }}
          exit={{ opacity: 0, x: 40, transition: { duration: 0.16 } }}
          className="fixed bottom-[60px] right-3 z-[70] w-[364px] rounded-[8px] border border-black/10 bg-[#fbfbfb]/95 p-3 font-win text-[#1b1b1b] shadow-[0_12px_40px_rgb(0_0_0/0.25)] backdrop-blur-xl dark:border-white/10 dark:bg-[#2b2b2b]/95 dark:text-white"
        >
          <div className="mb-2 flex items-center gap-2 text-[12px] opacity-80">
            <OpenDexMark className="size-4" />
            <span>OpenDeX</span>
            <div className="flex-1" />
            <button type="button" aria-label="Bildirimi kapat" onClick={() => api.clearWinToast(toast.id)} className="flex size-6 items-center justify-center rounded-[4px] hover:bg-black/5 dark:hover:bg-white/10">
              <X className="size-3.5" />
            </button>
          </div>
          <p className="text-[14px] font-semibold leading-5">{toast.title}</p>
          <p className="mt-0.5 text-[13px] leading-[18px] opacity-80">{toast.body}</p>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                api.clearWinToast(toast.id);
                if (toast.action.id === 'quit-on-x') api.setQuitOnX(true);
              }}
              className="mt-3 h-8 w-full rounded-[4px] bg-black/[0.06] text-[13px] hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
            >
              {toast.action.label}
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
