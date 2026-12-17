import React, { useState, useEffect } from 'react';
import { Sparkles } from 'lucide-react';

import { useNotificationStore } from '../../state/notificationStore.js';

import { INITIAL_NOTIFICATIONS } from '../ClockCalendar.jsx';
import { formatRelativeTime } from '../../desktop/notifications/timeUtils.js';
import { t as tt } from '../../i18n/index.js';

/** The notifications the clock panel lists: the phone's (from the store) plus what the taskbar adds itself. */
export function useTaskbarNotifications() {
  const realNotifications = useNotificationStore((s) => s.notifications);
  const removeNotification = useNotificationStore((s) => s.removeNotification);
  const clearAll = useNotificationStore((s) => s.clearAll);
  const fetchNotifications = useNotificationStore((s) => s.fetchNotifications);

  const [notifications, setNotifications] = useState(INITIAL_NOTIFICATIONS);

  // Sync real notifications if present
  useEffect(() => {
    fetchNotifications().catch(() => {});
  }, [fetchNotifications]);

  useEffect(() => {
    if (realNotifications && realNotifications.length > 0) {
      const mapped = realNotifications.map((n) => ({
        id: String(n.id || n.key || Math.random()),
        appId: n.package || n.appName || 'system',
        appName: n.appName || n.title || tt('common.bildirim'),
        headline: n.title || n.headline || tt('taskbar.yeni_bildirim'),
        detail: n.text || n.detail || '',
        time: formatRelativeTime(n),
        icon: Sparkles,
      }));
      setNotifications(mapped);
    } else if (realNotifications && realNotifications.length === 0) {
      setNotifications([]);
    }
  }, [realNotifications]);

  return { realNotifications, removeNotification, clearAll, fetchNotifications, notifications, setNotifications };
}
