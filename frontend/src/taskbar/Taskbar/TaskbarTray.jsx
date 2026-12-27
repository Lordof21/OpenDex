import React from 'react';
import { ChevronUp, Maximize2, Minimize2, MonitorCog, Signal, Timer, Volume2, Wifi, WifiOff } from 'lucide-react';

import { cn } from '../../lib/utils.js';

import { DeviceTrayButton } from '../DeviceCenter.jsx';
import { DeviceLoadTrayButton } from '../../telemetry/DeviceLoadPanel/DeviceLoadPanel.jsx';
import { t as tt } from '../../i18n/index.js';
import { activeLocale } from '../../i18n/index.js';
import { BatteryGlyph, PILL_BUTTON, PILL_HEIGHT, SystemTrayButton, TRAY_PILL, TrayDivider } from './trayParts.jsx';

/** The right of the bar: desktop buttons, connection and battery, the phone, the focus timer and the clock. */
export default function TaskbarTray({
  rightRef, surface, quickView, toggleSurface, openQuick, isBrowserFullscreen, toggleBrowserFullscreen, dexQuickOpen, closePreview,
  setSurface, toggleDexQuickPanel, isWifiOn, batteryPercent, batteryInfo, focusActive, focusClock, now, notifications,
}) {
  return (
    <div
      ref={rightRef}
      className="flex h-full shrink-0 items-center justify-end justify-self-end gap-0.5 pl-0.5"
      aria-label={tt('taskbar.sistem_tepsisi')}
    >
      <div className="flex items-center">
        <SystemTrayButton
          className="hidden sm:inline-flex"
          label={tt('taskbar.gizli_simgeleri_goster')}
          active={surface === 'hidden'}
          onClick={() => toggleSurface('hidden')}
        >
          <ChevronUp />
        </SystemTrayButton>

        <SystemTrayButton
          className="max-[599px]:hidden"
          label={isBrowserFullscreen ? tt('taskbar.pencere_moduna_don_f11') : tt('taskbar.masaustunu_tam_ekran_yap_f11')}
          active={isBrowserFullscreen}
          onClick={toggleBrowserFullscreen}
        >
          {isBrowserFullscreen ? <Minimize2 /> : <Maximize2 />}
        </SystemTrayButton>

        <SystemTrayButton
          label={tt('taskbar.dex_hizli_ayarlari_ctrl_alt_d')}
          active={dexQuickOpen}
          data-dex-quick-toggle=""
          onClick={() => {
            closePreview();
            setSurface(null);
            toggleDexQuickPanel();
          }}
        >
          <MonitorCog />
        </SystemTrayButton>
      </div>

      <TrayDivider />

      {/* Bağlantı kapsülü: ses · Wi-Fi · sinyal · pil — her düğme ayrı vurgulanır (hangisinin açık olduğu belli) */}
      <div className={TRAY_PILL} role="group" aria-label={tt('taskbar.baglanti_ses_ve_pil_durumu')}>
        <SystemTrayButton
          className={PILL_BUTTON}
          label={tt('taskbar.ses_ayarlari_ve_mikser')}
          active={surface === 'quick' && (quickView === 'main' || quickView === 'mixer')}
          // The first page: the phone's sounds are there, the apps' own levels one press further.
          onClick={() => openQuick('main')}
        >
          <Volume2 />
        </SystemTrayButton>

        <SystemTrayButton
          className={PILL_BUTTON}
          label={isWifiOn === null ? `${tt('taskbar.wi_fi')}: ${tt('taskbar.bilinmiyor')}` : isWifiOn ? tt('taskbar.wi_fi_bagli') : tt('taskbar.wi_fi_kapali')}
          active={surface === 'quick' && quickView === 'wifi'}
          onClick={() => openQuick('wifi')}
        >
          {isWifiOn === false ? <WifiOff /> : <Wifi className={cn(isWifiOn === null && 'opacity-40')} />}
        </SystemTrayButton>

        <SystemTrayButton
          className={cn(PILL_BUTTON, 'hidden sm:inline-flex')}
          label={tt('taskbar.mobil_sinyal')}
          active={false}
          onClick={() => openQuick('main')}
        >
          <Signal />
        </SystemTrayButton>

        {/* No phone, no figure: a battery is drawn only when the phone told its level. */}
        {batteryPercent !== null && (
          <SystemTrayButton
            // Sabit genişlik: yüzde 99 → 100 olunca (ve rakam sayısı değişince) soldaki her şey kaymasın.
            className={cn(PILL_BUTTON, 'w-10 gap-0.5 px-0')}
            label={tt('taskbar.pil_yuzde_batterypercent_value', { batteryPercent, value: batteryInfo?.is_charging ? tt('taskbar.sarj_oluyor') : tt('taskbar.pilde') })}
            active={surface === 'quick' && quickView === 'battery'}
            onClick={() => openQuick('battery')}
          >
            <BatteryGlyph percent={batteryPercent} charging={Boolean(batteryInfo?.is_charging)} />
            <span
              className={cn(
                'font-mono text-[11px] font-semibold tabular-nums',
                !batteryInfo?.is_charging && batteryPercent <= 20 && 'text-destructive'
              )}
            >
              {batteryPercent}
            </span>
          </SystemTrayButton>
        )}
      </div>

      <TrayDivider />

      {/* Telefon kapsülü: sıcaklık (yük paneli) · cihaz merkezi. Dar çubukta yük düğmesi gizlenir, cihaz düğmesi kalır. */}
      <div className={TRAY_PILL} role="group" aria-label={tt('common.telefon')}>
        <DeviceLoadTrayButton
          className={cn(PILL_HEIGHT, 'max-[899px]:hidden')}
          open={surface === 'load'}
          onOpen={() => toggleSurface('load')}
        />
        <DeviceTrayButton
          className={PILL_HEIGHT}
          open={surface === 'devices'}
          onOpen={() => toggleSurface('devices')}
        />
      </div>

      <TrayDivider />

      {/* Odak zamanlayıcısı kapsülü (yalnız oturum açıkken) */}
      {focusActive && (
        <button
          type="button"
          onClick={() => toggleSurface('clock')}
          className="hidden h-[28px] shrink-0 cursor-pointer items-center gap-1.5 self-center rounded-full border border-status-active/40 bg-status-active/15 px-2.5 text-status-active outline-none transition-colors hover:bg-status-active/25 focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          aria-label={tt('taskbar.odak_oturumu_kalan_sure_focusclock', { focusClock })}
        >
          <Timer className="size-3.5" />
          <span className="font-mono text-[11px] font-semibold tabular-nums">
            {focusClock}
          </span>
        </button>
      )}

      {/* Digital Clock & Date */}
      <div
        className={cn(
          'group/clock flex h-8 shrink-0 cursor-pointer items-center rounded-xl px-2 transition-colors hover:bg-accent/65',
          surface === 'clock' && 'bg-accent text-accent-foreground'
        )}
      >
        <button
          type="button"
          className={cn(
            'relative flex flex-col items-end justify-center gap-0.5 text-right transition-colors hover:bg-transparent cursor-pointer group-hover/clock:text-taskbar-foreground',
            surface === 'clock'
              ? 'text-accent-foreground'
              : 'text-taskbar-foreground/85'
          )}
          onClick={() => toggleSurface('clock')}
          aria-label={tt('taskbar.saat_takvim_ve_bildirim_merkezi_count', { count: notifications.length })}
        >
          <span className="font-mono text-sm font-bold leading-[17px] tabular-nums">
            {now
              ? new Intl.DateTimeFormat(activeLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(now)
              : '--:--'}
          </span>
          <span
            className={cn(
              'hidden font-sans text-[11.5px] font-medium leading-[15px] sm:block',
              surface === 'clock'
                ? 'text-accent-foreground/80'
                : 'text-muted-foreground group-hover/clock:text-taskbar-foreground'
            )}
          >
            {now
              ? new Intl.DateTimeFormat(activeLocale(), {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                }).format(now)
              : '--.--.----'}
          </span>
        </button>
      </div>
    </div>
  );
}
