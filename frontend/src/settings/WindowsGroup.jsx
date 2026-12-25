// Bildirimler: telefon bildirimleri bilgisayarda. Temel sayfada yalnız anahtarı ve "hangi uygulamalar" yolu durur.
import React, { useEffect, useState } from 'react';
import { Bell, ChevronRight, EyeOff } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { Callout, Group, ToggleRow } from './controls.jsx';
import { inTauri } from '../lib/isTauri.js';
import { invokeShell } from '../lib/tauriShell.js';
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

/** `onApps`: given on the basic page, which has the switch and the way to the rest. */
export default function WindowsGroup({ values: v, actions: a, onApps = null }) {
  const off = useWindowsNotificationsOff(v.windowsNotifications);
  return (
    <div className="space-y-3">
      <Group>
        <ToggleRow item="windowsNotifications" icon={Bell} checked={v.windowsNotifications} onToggle={() => a.toggle('windows_notifications', v.windowsNotifications)} />
        {onApps && v.windowsNotifications && (
          <button type="button" onClick={onApps}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-3.5 py-2 pl-[3.6rem] text-left text-[12px] font-semibold text-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="flex-1">{t('notify_apps.which')}</span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </button>
        )}
        {!onApps && v.windowsNotifications && (
          <ToggleRow
            item="windowsNotificationsHide"
            icon={EyeOff}
            checked={v.windowsNotificationsHide}
            onToggle={() => a.toggle('windows_notifications_hide_content', v.windowsNotificationsHide)}
          />
        )}
        {/* While the warning below is up, it carries this button. */}
        {!onApps && inTauri() && !off && (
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
