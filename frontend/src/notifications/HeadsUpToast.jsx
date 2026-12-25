// Sağ üst anlık bildirim (heads-up). Kart, bildirim merkezindekiyle AYNI bileşendir (NotificationCard): aynı dil, aynı
// eylemler. Süre fareyle üzerine gelince kaldığı yerden duraklar (baştan başlamaz); geri sayım çizgisi de onunla donar.
import React, { useEffect, useRef, useState } from 'react';
import { useNotificationStore } from '../state/notificationStore.js';
import { useNotificationWindowRouting } from '../window/useNotificationWindowRouting.js';
import NotificationCard from './NotificationCard.jsx';
import { toCardModel } from './notificationVisuals.js';
import { openUrlOnPc } from '../links/pageLinks.js';
import { isWriting } from '../state/replyDrafts.js';

export const TOAST_DURATION_MS = 5000;

// Stack geometry behind the newest toast (iOS "yığın"): older cards are plates — bottom-aligned with the newest, each a
// little lower, narrower and fainter, content hidden (only their surface peeks out).
const STACK_Y = 8;
const STACK_SCALE = 0.05;
const STACK_OPACITY = [1, 0.85, 0.6];


const HeadsUpToast = React.forwardRef(function HeadsUpToast({ toast, index = 0, stacked = false, paused: hovered = false }, ref) {
  const dismissToast = useNotificationStore((s) => s.dismissToast);
  const markRead = useNotificationStore((s) => s.markRead);
  const privacyMode = useNotificationStore((s) => s.privacyMode);
  const openWindowForNotification = useNotificationWindowRouting();
  // The time also stands still in the open answer field: while it has the focus, or has something in it.
  const draft = useNotificationStore((s) => s.drafts[toast.id]);
  const [focused, setFocused] = useState(false);
  const paused = hovered || isWriting(draft) || (focused && draft?.state === 'EDITING');

  // Remaining-time timer: pausing keeps what is left instead of restarting the full duration.
  const remainingRef = useRef(TOAST_DURATION_MS);
  const startedRef = useRef(0);
  const arrivalRef = useRef(toast.toastSeq);
  useEffect(() => {
    // A new message in this card (also one that brings it back while it fades out, its timer already spent): the full time again.
    if (arrivalRef.current !== toast.toastSeq) {
      arrivalRef.current = toast.toastSeq;
      remainingRef.current = TOAST_DURATION_MS;
    }
    if (paused) return undefined;
    startedRef.current = Date.now();
    const timer = setTimeout(() => dismissToast(toast.id), remainingRef.current);
    return () => {
      clearTimeout(timer);
      remainingRef.current = Math.max(400, remainingRef.current - (Date.now() - startedRef.current));
    };
  }, [paused, toast.id, toast.toastSeq, dismissToast]);

  const model = toCardModel(toast);

  const handleOpen = async () => {
    if (!toast.package) return;
    dismissToast(toast.id);
    markRead([toast.id]);
    await openWindowForNotification(toast);
  };

  const handleMarkRead = () => {
    markRead([toast.id]);
    dismissToast(toast.id);
  };

  // The page the notification stands for opens in this computer's browser; the notification is then dealt with.
  const handleOpenOnPc = async () => {
    if (!model.webUrl || !(await openUrlOnPc(model.webUrl))) return;
    markRead([toast.id]);
    dismissToast(toast.id);
  };

  const depth = Math.min(index, STACK_OPACITY.length - 1);
  const stackPose = stacked
    ? { opacity: STACK_OPACITY[depth], y: depth * STACK_Y, scale: 1 - depth * STACK_SCALE, filter: 'blur(0px)' }
    : undefined;

  return (
    <div
      ref={ref}
      onFocus={(event) => setFocused(event.target.tagName === 'TEXTAREA')}
      onBlur={() => setFocused(false)}
      className={stacked ? 'pointer-events-none absolute inset-x-0 bottom-0' : 'pointer-events-auto relative'} style={{ zIndex: 10 - index }}
    >
      <NotificationCard
        model={model}
        variant="toast"
        privacy={privacyMode}
        interactive={!stacked}
        collapsed={stacked}
        animate={stackPose}
        style={stacked ? { transformOrigin: '50% 100%' } : undefined}
        onOpen={handleOpen}
        onDismiss={() => dismissToast(toast.id)}
        onMarkRead={handleMarkRead}
        onOpenOnPc={handleOpenOnPc}
        footer={
          !stacked && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-notification-hover/60" aria-hidden="true">
              <span
                key={toast.toastSeq}
                className="notif-countdown notif-progress block h-full"
                style={{
                  animationDuration: `${TOAST_DURATION_MS}ms`,
                  animationPlayState: paused ? 'paused' : 'running',
                }}
              />
            </span>
          )
        }
      />
    </div>
  );
});

export default HeadsUpToast;
