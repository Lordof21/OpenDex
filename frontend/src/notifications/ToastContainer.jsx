import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup } from 'framer-motion';
import { useNotificationStore } from '../state/notificationStore.js';
import HeadsUpToast from './HeadsUpToast.jsx';
import { isWriting } from '../state/replyDrafts.js';
import { t } from '../i18n/index.js';

// Sağ üst anlık bildirimler: en yenisi önde, eskileri arkasında yığın (iOS). Fareyle üzerine gelince yığın açılır ve
// süreler durur — okurken hiçbir bildirim elinizin altından kaybolmaz. Yanıt yazılırken de yığın açık kalır.
export default function ToastContainer() {
  const activeToasts = useNotificationStore((s) => s.activeToasts);
  const writing = useNotificationStore((s) => s.activeToasts.some((toast) => isWriting(s.drafts[toast.id])));
  const [hover, setHover] = useState(false);
  const stackRef = useRef(null);
  const empty = activeToasts.length === 0;
  const expanded = hover || writing || activeToasts.length <= 1;

  // A card that goes away under the pointer sends no mouseleave. Without these two, the pause outlives it and the next
  // notification stays on screen: nothing listed means nothing is hovered, and a pointer seen elsewhere has left.
  useEffect(() => {
    if (empty) setHover(false);
  }, [empty]);
  useEffect(() => {
    if (!hover) return undefined;
    const onMove = (event) => {
      if (!stackRef.current?.contains(event.target)) setHover(false);
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [hover]);

  return (
    <aside
      aria-label={t('notifications.anlik_bildirimler')}
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-4 z-headsUpToast w-[min(23rem,calc(100vw-2rem))]"
    >
      <div
        ref={stackRef}
        className="pointer-events-auto relative flex flex-col gap-2.5"
        onMouseEnter={() => setHover(!empty)}
        onMouseLeave={() => setHover(false)}
      >
        <LayoutGroup>
          <AnimatePresence initial={false} mode="popLayout">
            {activeToasts.map((toast, index) => (
              <HeadsUpToast
                key={toast.id}
                toast={toast}
                index={index}
                stacked={!expanded && index > 0}
                paused={hover}
              />
            ))}
          </AnimatePresence>
        </LayoutGroup>
      </div>
    </aside>
  );
}
