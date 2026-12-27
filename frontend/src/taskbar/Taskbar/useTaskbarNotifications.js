import React, { useState, useEffect, useMemo } from 'react';
import { Sparkles } from 'lucide-react';

import { useNotificationStore } from '../../state/notificationStore.js';

import { formatRelativeTime } from '../../desktop/notifications/timeUtils.js';
import { t as tt } from '../../i18n/index.js';

/** The notifications the clock panel lists: the phone's (from the store) plus what the taskbar adds itself. */
export function useTaskbarNotifications() {
  const realNotifications = useNotificationStore((s) => s.notifications);
  const removeNotification = useNotificationStore((s) => s.removeNotification);
  const clearAll = useNotificationStore((s) => s.clearAll);
  const fetchNotifications = useNotificationStore((s) => s.fetchNotifications);

  // The page's own rows (the focus timer) stand beside the phone's: a message that arrives must not wipe them.
  const [own, setOwn] = useState([]);
  const [fromPhone, setFromPhone] = useState([]);
  const notifications = useMemo(() => [...own, ...fromPhone], [own, fromPhone]);

  // Sync real notifications if present
  useEffect(() => {
    fetchNotifications().catch(() => {});
  }, [fetchNotifications]);

  useEffect(() => {
    setFromPhone((realNotifications || []).map((n) => ({
        id: String(n.id || n.key || Math.random()),
        appId: n.package || n.appName || 'system',
        appName: n.appName || n.title || tt('common.bildirim'),
        headline: n.title || n.headline || tt('taskbar.yeni_bildirim'),
        detail: n.text || n.detail || '',
        time: formatRelativeTime(n),
        icon: Sparkles,
      })));
  }, [realNotifications]);

  return { realNotifications, removeNotification, clearAll, fetchNotifications, notifications, setNotifications: setOwn };
}
