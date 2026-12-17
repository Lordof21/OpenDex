import React, { useState, useEffect, useCallback } from 'react';
import { Timer } from 'lucide-react';


import { t as tt } from '../../i18n/index.js';

/** The focus (pomodoro) session: how long, how much is left, and the notice when it ends. */
export function useFocusTimer(setNotifications) {
  const [focusMinutes, setFocusMinutes] = useState(35);
  const [focusEndsAt, setFocusEndsAt] = useState(null);
  const [focusRemaining, setFocusRemaining] = useState(0);
  const focusActive = focusEndsAt !== null;

  useEffect(() => {
    if (focusEndsAt === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000));
      setFocusRemaining(left);
      if (left > 0) return;
      setFocusEndsAt(null);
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
