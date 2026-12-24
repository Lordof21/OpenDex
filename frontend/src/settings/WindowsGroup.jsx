// Güç & Cihaz › Windows: telefon uygulamaları aramada, telefon bildirimleri Windows'ta.
import React, { useEffect, useState } from 'react';
import { Bell, EyeOff, Search } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { Callout, Group, ToggleRow } from './controls.jsx';
import { inTauri } from '../lib/isTauri.js';
import { invokeShell } from '../lib/tauriShell.js';
import { systemName } from '../lib/platform.js';
import { t } from '../i18n/index.js';

/** True only when Windows itself says its notifications are switched off. Re-read when the user comes back from Windows Settings. */
function useWindowsNotificationsOff(watch) {
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!watch || !inTauri()) {
      setOff(false);
      return undefined;
    }
    let stale = false;
    const read = () => {
      invokeShell('win_toasts_enabled').then((on) => {
        if (!stale) setOff(on === false);
      });
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      stale = true;
      window.removeEventListener('focus', read);
    };
  }, [watch]);
  return off;
}

const openWindowsSettings = () => invokeShell('win_toasts_open_settings');

/** `only="notifications"`: the basic page's part of it. */
export default function WindowsGroup({ values: v, actions: a, only = null }) {
  const off = useWindowsNotificationsOff(v.windowsNotifications);
  return (
    <div className="space-y-3">
      <Group title={systemName()}>
        {!only && <ToggleRow item="windowsSearch" icon={Search} checked={v.windowsSearch} onToggle={() => a.toggle('windows_search_apps', v.windowsSearch)} />}
        <ToggleRow item="windowsNotifications" icon={Bell} checked={v.windowsNotifications} onToggle={() => a.toggle('windows_notifications', v.windowsNotifications)} />
        {!only && v.windowsNotifications && (
          <ToggleRow
            item="windowsNotificationsHide"
            icon={EyeOff}
            checked={v.windowsNotificationsHide}
            onToggle={() => a.toggle('windows_notifications_hide_content', v.windowsNotificationsHide)}
          />
        )}
        {/* While the warning below is up, it carries this button. */}
        {!only && inTauri() && !off && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-3">
            <p className="text-[11.5px] leading-[16px] text-muted-foreground">{t('wintoast.os_row_desc')}</p>
            <Button variant="outline" size="sm" onClick={openWindowsSettings}>{t('wintoast.os_off_open')}</Button>
          </div>
        )}
      </Group>
      {off && (
        <Callout
          tone="warn"
          title={t('wintoast.os_off_title')}
          action={<Button size="sm" onClick={openWindowsSettings}>{t('wintoast.os_off_open')}</Button>}
        >
          {t('wintoast.os_off_desc')}
        </Callout>
      )}
    </div>
  );
}
