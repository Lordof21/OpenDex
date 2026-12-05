// Windows 11 tarzı küçük bağlam menüsü (tepsi ikonuna / görev çubuğu düğmesine sağ tık). Sahnenin parçası.
import { motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { cn } from '../lib/cn.js';

export function WinMenu({ x, onClose, items }) {
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  const left = Math.min(Math.max(8, x - 110), window.innerWidth - 236);
  return (
    <motion.div
      ref={ref}
      role="menu"
      data-keeps-flyout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.15, ease: [0, 0, 0, 1] } }}
      exit={{ opacity: 0, transition: { duration: 0.08 } }}
      style={{ left, bottom: 56 }}
      className="fixed z-[80] w-[228px] rounded-[8px] border border-black/10 bg-[#f9f9f9]/95 p-1 font-win text-[12px] text-[var(--win-fg)] shadow-[0_8px_32px_rgb(0_0_0/0.22)] backdrop-blur-xl dark:border-white/10 dark:bg-[#2c2c2c]/95"
    >
      {items.map((item, i) =>
        item.separator ? (
          <div key={`s${i}`} className="mx-2 my-1 h-px bg-black/10 dark:bg-white/10" />
        ) : (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={cn(
              'flex h-8 w-full items-center gap-3 rounded-[4px] px-3 text-left outline-none hover:bg-black/5 focus-visible:bg-black/5 dark:hover:bg-white/10 dark:focus-visible:bg-white/10',
              item.bold && 'font-semibold',
            )}
          >
            {item.icon && <item.icon className="size-4 opacity-80" strokeWidth={1.7} />}
            {item.label}
          </button>
        ),
      )}
    </motion.div>
  );
}
