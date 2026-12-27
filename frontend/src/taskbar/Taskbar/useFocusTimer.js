import React, { useState, useEffect, useCallback } from 'react';
import { Timer } from 'lucide-react';


import { useSystemStore } from '../../state/systemStore.js';
import { useNotificationStore } from '../../state/notificationStore.js';
import { playNotificationEarcon } from '../../notifications/NotificationSound.js';
import { t as tt } from '../../i18n/index.js';

/** The focus (pomodoro) session: how long, how much is left, and the notice when it ends. */
export function useFocusTimer(setNotifications) {
  const [focusMinutes, setFocusMinutes] = useState(35);
  const [focusEndsAt, setFocusEndsAt] = useState(null);
  const [focusRemaining, setFocusRemaining] = useState(0);
  const focusActive = focusEndsAt !== null;

  useEffect(() => {
    if (focusEndsAt === null) return;
    let over = false;
    const tick = () => {
      if (over) return;
      const left = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000));
      setFocusRemaining(left);
      if (left > 0) return;
      over = true;
      setFocusEndsAt(null);
      // It ends while something else is being done: a row in a closed list would tell nobody.
      const system = useSystemStore.getState();
      system.pushToast?.(tt('taskbar.focusminutes_dakikalik_odak_suren', { focusMinutes }), { title: tt('taskbar.odak_oturumu_tamamlandi'), tone: 'success', durationMs: 12_000 });
      if (useNotificationStore.getState().soundEnabled) playNotificationEarcon();
      setNotifications((current) => [
        {
          id: `focus-${Date.now()}`,
          appId: 'focus',
          appName: tt('taskbar.odak'),
          headline: tt('taskbar.odak_oturumu_tamamlandi'),
          detail: tt('taskbar.focusminutes_dakikalik_odak_suren', { focusMinutes }),
          time: tt('taskbar.simdi'),
          icon: Timer,
        },
        ...current,
      ]);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [focusEndsAt, focusMinutes]);

  const toggleFocus = useCallback(() => {
    setFocusEndsAt((current) => (current === null ? Date.now() + focusMinutes * 60_000 : null));
  }, [focusMinutes]);

  const focusClock = `${String(Math.floor(focusRemaining / 60)).padStart(2, '0')}:${String(
    focusRemaining % 60
  ).padStart(2, '0')}`;

  return { focusMinutes, setFocusMinutes, focusActive, focusClock, toggleFocus };
}
