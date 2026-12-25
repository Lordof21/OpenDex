import React, { useState } from 'react';

import { api } from '../../lib/api.js';
import { t } from '../../i18n/index.js';
import { isOwnTool } from '../../window/mirrorPackage.js';

/** Re-fetching app icons from the phone: one app, or all of them three at a time. */
export function useDesktopIconRefresh(appsRef, pushToast) {
  const [iconSweep, setIconSweep] = useState(null);   // { done, total } while every icon is re-fetched
  const [iconVersions, setIconVersions] = useState({});

  // Force re-extract app icon from device
  const handleForceReExtractIcon = async (app) => {
    pushToast(t('desktop.display_name_ikonu_cihazdan_yeniden', { display_name: app.display_name }));
    try {
      const res = await api.post(`/api/apps/icon-v2/${encodeURIComponent(app.package)}/refresh`);
      if (res?.ok) {
        setIconVersions((prev) => ({ ...prev, [app.package]: Date.now() }));
        const kb = Math.round(((res.bytes || 0) / 1024) * 10) / 10;
        pushToast(t('desktop.ikon_basarili_display_name_kb_kb', { display_name: app.display_name, kb, value: res.duration_ms || 0 }));
      } else {
        pushToast(t('desktop.ikon_hatasi_display_name_value', { display_name: app.display_name, value: res?.error || t('desktop.cekilemedi') }));
      }
    } catch (err) {
      pushToast(t('desktop.ikon_istek_hatasi_display_name_value', { display_name: app.display_name, value: err.message || err }));
    }
  };

  // Every phone app's icon fetched again from the phone (an app that changed its icon, a cache that kept a wrong one). Three at a
  // time: the phone is not asked a hundred things at once, and each icon is swapped in as soon as it arrives.
  const ICON_SWEEP_PARALLEL = 3;
  const handleRefreshAllIcons = async () => {
    if (iconSweep) return;
    const list = appsRef.current.filter((app) => app?.package && !app.isBuiltin && !isOwnTool(app.package));
    if (!list.length) return;
    let done = 0;
    let failed = 0;
    setIconSweep({ done, total: list.length });
    pushToast(t('desktop.ikonlar_yenileniyor', { total: list.length }));
    const queue = [...list];
    const worker = async () => {
      while (queue.length) {
        const app = queue.shift();
        try {
          const res = await api.post(`/api/apps/icon-v2/${encodeURIComponent(app.package)}/refresh`);
          if (res?.ok) setIconVersions((prev) => ({ ...prev, [app.package]: Date.now() }));
          else failed += 1;
        } catch {
          failed += 1;
        }
        done += 1;
        setIconSweep({ done, total: list.length });
      }
    };
    await Promise.all(Array.from({ length: ICON_SWEEP_PARALLEL }, worker));
    setIconSweep(null);
    pushToast(failed
      ? t('desktop.ikonlar_yenilendi_hatali', { ok: list.length - failed, failed })
      : t('desktop.ikonlar_yenilendi', { ok: list.length }));
  };

  return { iconSweep, iconVersions, handleForceReExtractIcon, handleRefreshAllIcons };
}
