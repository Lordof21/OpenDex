// Pencereler & Geçiş (pencere davranışı, telefon ⟷ PC aktarımı, uyumluluk), Görünüm (tema, arka plan), Güç & Cihaz.

import React from 'react';
import {
  AppWindow,
  BatteryCharging,
  Bell,
  Blocks,
  Cpu,
  GripHorizontal,
  Layers,
  Lock,
  Maximize2,
  Monitor,
  Moon,
  MousePointer2,
  Palette,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  Wifi,
  PlaneLanding,
  Smartphone,
  Sparkles,
  Sun,
  Zap,
  EyeOff,
  ClipboardList,
} from 'lucide-react';
import Button from '../../ui/Button.jsx';
import CaptureFoldersGroup from '../CaptureFoldersGroup.jsx';
import { CloseActionGroup, StartGroup, InterfaceSizeGroup, LanguageGroup, ShowHotkeyGroup } from '../ShellGroups.jsx';
import NotificationApps from '../NotificationApps.jsx';
import WindowsGroup from '../WindowsGroup.jsx';
import { systemName } from '../../lib/platform.js';
import { openSetup } from '../../setup/SetupDialog.jsx';
import { Callout, ChoiceGroup, Group, Page, PrecisionSlider, SliderField, ToggleRow } from '../controls.jsx';
import { MOUSE_SENSITIVITY_RANGE, useKeymapStore } from '../../keymapper/keymapStore.js';
import {
  APP_CLOSED_OPTIONS,
  CLIPBOARD_OPTIONS,
  PANIC_HOTKEY_OPTIONS,
  TCPIP_EXIT_OPTIONS,
  WINDOW_CLOSE_OPTIONS,
  GPU_OPTIONS,
  HANDOFF_OPTIONS,
  PRELANDING_OPTIONS,
  SECTIONS,
  PALETTE_OPTIONS,
  THEME_OPTIONS,
  WINDOWING_MODE_OPTIONS,
  settingItem,
} from '../settingsModel.js';
import { useGpuPreference } from '../useGpuPreference.js';
import { t } from '../../i18n/index.js';

const WINDOWING_ICONS = { eco: Zap, independent: Monitor, hybrid: Sparkles };
const PRELANDING_ICONS = { auto: Sparkles, on: PlaneLanding, off: Smartphone };
const HANDOFF_ICONS = { fullscreen: Maximize2, freeform: AppWindow };
const THEME_ICONS = { light: Sun, dark: Moon };

/** A kit's own colours, drawn in fixed values (the tokens would show the kit in force, not this one): ground, card, ink. */
function swatch(ground, card, ink) {
  return function Swatch() {
    return (
      <span aria-hidden="true" className="relative inline-flex size-4 overflow-hidden rounded-full ring-1 ring-black/15" style={{ background: ground }}>
        <span className="absolute inset-y-0 right-0 w-1/2" style={{ background: card }} />
        <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: ink }} />
      </span>
    );
  };
}
const PALETTE_ICONS = {
  mono: swatch('oklch(0.952 0.003 106.4)', 'oklch(0.991 0 0)', 'oklch(0.182 0 0)'),
  beige: swatch('oklch(0.97 0.006 80)', 'oklch(0.9 0.018 74)', 'oklch(0.25 0.018 64)'),
};

/** Klavye + fare (oyun düzeni): fareyle bakış. Ayar bu bilgisayardadır (tuş düzenleri gibi); telefon/backend ayarı değildir. */
function MouseLookGroup() {
  const prefs = useKeymapStore((s) => s.prefs);
  const setMousePrefs = useKeymapStore((s) => s.setMousePrefs);
  return (
    <div className="space-y-3">
      <Group title={t('settings.klavye_ve_fare_oyun')}>
        <ToggleRow
          item="mouseLook"
          icon={MousePointer2}
          checked={prefs.mouseLook}
          onToggle={() => setMousePrefs({ mouseLook: !prefs.mouseLook })}
        />
      </Group>
      {prefs.mouseLook && (
        <SliderField item="mouseSensitivity" title={t('settings.fare_duyarliligi')} readout={`${prefs.mouseSensitivity.toFixed(1)}×`}>
          <PrecisionSlider
            value={prefs.mouseSensitivity}
            min={MOUSE_SENSITIVITY_RANGE.min}
            max={MOUSE_SENSITIVITY_RANGE.max}
            step={0.1}
            onCommit={(value) => setMousePrefs({ mouseSensitivity: Math.round(value * 10) / 10 })}
            label={t('settings.fare_duyarliligi')}
            unit="×"
            ticks={[0.5, 1, 1.5, 2, 3]}
          />
        </SliderField>
      )}
    </div>
  );
}

export function WindowsSection({ ctl }) {
  const { values: v, actions: a } = ctl;
  return (
    <Page icon={AppWindow} title={SECTIONS.windows.label} subtitle={SECTIONS.windows.subtitle}>
      <ChoiceGroup
        item="windowingMode"
        icon={Layers}
        options={WINDOWING_MODE_OPTIONS}
        optionIcons={WINDOWING_ICONS}
        value={v.windowingMode}
        onChange={a.setWindowingMode}
        columns={3}
        detail={t('settings.bu_yalnizca_yeni_bir_pencere_nerede')}
      />

      <Group title={t('settings.pencere_davranisi')}>
        <ToggleRow item="headerHover" icon={GripHorizontal} checked={v.headerHover} onToggle={() => a.toggle('header_hover_mode', v.headerHover)} />
        <ToggleRow item="dpLock" icon={Lock} checked={v.dpLock} onToggle={() => a.toggle('dp_lock_enabled', v.dpLock)} />
      </Group>

      <MouseLookGroup />

      <div className="space-y-3">
        <ChoiceGroup
          item="handoffWindowing"
          icon={Smartphone}
          options={HANDOFF_OPTIONS}
          optionIcons={HANDOFF_ICONS}
          value={v.handoffWindowing}
          onChange={a.setHandoffWindowing}
          columns={2}
        >
          <p className="mt-2 text-[11px] leading-[15px] text-muted-foreground">
            {t('settings.bu_secim_yalniz_telefona_aktar')}
          </p>
        </ChoiceGroup>
        <StartGroup />
        <CloseActionGroup />
        <ChoiceGroup item="windowClose" icon={Blocks} options={WINDOW_CLOSE_OPTIONS} value={v.windowClose} onChange={a.setWindowClose} columns={2}>
          <p className="mt-2 text-[11px] leading-[15px] text-muted-foreground">{t('settings.x_kapsam_notu')}</p>
        </ChoiceGroup>
        <ChoiceGroup item="appClosed" icon={Blocks} options={APP_CLOSED_OPTIONS} value={v.appClosed} onChange={a.setAppClosed} columns={2} />
      </div>

      <div className="space-y-3">
        <Callout tone="tip" title={t('settings.gecis_uyumlulugu_ileri_duzey')}>
          {t('settings.telefon_pc_gecisinde_uygulamalarin')}
        </Callout>
        <ChoiceGroup
          item="handoffPrelanding"
          icon={PlaneLanding}
          options={PRELANDING_OPTIONS}
          optionIcons={PRELANDING_ICONS}
          value={v.handoffPrelanding}
          onChange={a.setHandoffPrelanding}
          columns={3}
        >
          <p className="mt-2 text-[11px] leading-[15px] text-muted-foreground">
            {t('settings.telefona_aktar_denince_sanal_ekran_pc')} {t('settings.pencere_kendi_on_inis_secimini')}
          </p>
        </ChoiceGroup>
        <Group>
          <ToggleRow
            item="stealth"
            icon={ShieldCheck}
            checked={v.stealth}
            onToggle={() => a.toggle('stealth_dpi_enabled', v.stealth)}
            detail={t('settings.telefonda_zaten_calisan_bir_uygulama')}
          />
          <ToggleRow
            item="densityRefresh"
            icon={RefreshCw}
            checked={v.densityRefresh}
            onToggle={() => a.toggle('density_refresh_enabled', v.densityRefresh)}
            detail={t('settings.bir_uygulama_dpi_degisimini_yasadiysa')}
          />
          <ToggleRow
            item="densityRefreshHard"
            icon={RefreshCw}
            badge={t('settings.ileri')}
            checked={v.densityRefreshHard}
            onToggle={() => a.toggle('density_refresh_hard', v.densityRefreshHard)}
            disabled={!v.densityRefresh}
            detail={t('settings.yalnizca_nazik_yenileme_yetmiyorsa')}
          />
        </Group>
      </div>

      {/* Screenshots and videos of a window: where they are saved (desktop app only). */}
      <CaptureFoldersGroup />
    </Page>
  );
}

/** Which notifications of the phone come up on this computer. Without the main switch the rest has nothing to say. */
export function NotificationsSection({ ctl }) {
  const { live, values: v, actions: a } = ctl;
  return (
    <Page icon={Bell} title={SECTIONS.notifications.label} subtitle={SECTIONS.notifications.subtitle}>
      <WindowsGroup values={v} actions={a} />
      {v.windowsNotifications && <NotificationApps live={live} actions={a} />}
    </Page>
  );
}

export function AppearanceSection({ ctl }) {
  const { values: v, actions: a } = ctl;
  return (
    <Page icon={Palette} title={SECTIONS.appearance.label} subtitle={SECTIONS.appearance.subtitle}>
      <LanguageGroup />
      <InterfaceSizeGroup />
      <ChoiceGroup item="palette" icon={Palette} options={PALETTE_OPTIONS} optionIcons={PALETTE_ICONS} value={v.palette} onChange={a.setPalette} columns={2} />
      <ChoiceGroup item="theme" icon={Palette} options={THEME_OPTIONS} optionIcons={THEME_ICONS} value={v.theme} onChange={a.setTheme} columns={2} />
    </Page>
  );
}

/** Hangi ekran kartı arayüzü çizer (yalnız masaüstü uygulaması; src-tauri/src/gpu.rs). Seçim bir sonraki açılışta geçerli olur. */
function GpuGroup() {
  const gpu = useGpuPreference();
  if (!gpu.ready) return null;
  if (!gpu.supported) {
    return (
      <Callout tone="info" title={settingItem('gpuPreference').title}>
        {t('settings.ekran_karti_secimi_masaustu_uygulamasina')}
      </Callout>
    );
  }
  return (
    <div className="space-y-3">
      <ChoiceGroup item="gpuPreference" icon={Cpu} options={GPU_OPTIONS} value={gpu.saved} onChange={gpu.choose} columns={3}>
        {gpu.renderer && <p className="mt-2 text-[11px] leading-[15px] text-muted-foreground">{t('settings.su_an_gpu', { gpu: gpu.renderer })}</p>}
      </ChoiceGroup>
      {gpu.saved !== gpu.active && (
        <Callout
          tone="warn"
          title={t('settings.yeniden_baslatma_gerekli')}
          action={
            <Button size="sm" onClick={gpu.restart} loading={gpu.restarting} startIcon={<RotateCw />}>
              {t('common.uygulamayi_yeniden_baslat')}
            </Button>
          }
        >
          {t('settings.secimin_uygulanmasi_icin_opendex_i_kapatip')}
        </Callout>
      )}
      {gpu.restartFailed === 'dev_session' && <Callout tone="info">{t('settings.gelistirme_oturumunda_otomatik_yeniden_baslatma_yok')}</Callout>}
      {gpu.restartFailed === 'failed' && <Callout tone="warn">{t('settings.opendex_yeniden_baslatilamadi_kapatip_elle_ac')}</Callout>}
      {gpu.failed && <Callout tone="warn">{t('settings.ekran_karti_tercihi_kaydedilemedi')}</Callout>}
    </div>
  );
}

export function PowerSection({ ctl }) {
  const { values: v, actions: a } = ctl;
  return (
    <Page icon={BatteryCharging} title={SECTIONS.power.label} subtitle={SECTIONS.power.subtitle}>
      <Group title={t('settings.pil_isi')}>
        <ToggleRow item="dimPhone" icon={Monitor} checked={v.dimPhone} onToggle={() => a.toggle('screen_off_while_mirroring', v.dimPhone)} />
      </Group>
      <Group title={t('settings.baglanti_kararliligi')}>
        <ToggleRow item="autoConnect" icon={Wifi} checked={v.autoConnect} onToggle={() => a.toggle('auto_connect_wireless', v.autoConnect)} />
        <ToggleRow item="usbStability" icon={ShieldCheck} checked={v.usbStability} onToggle={() => a.toggle('usb_stability_guard', v.usbStability)} />
      </Group>
      <Group title={t('presence.group')}>
        <ToggleRow item="pauseWhenLocked" icon={Lock} checked={v.pauseWhenLocked} onToggle={() => a.toggle('pause_when_locked', v.pauseWhenLocked)} />
      </Group>
      <Group title={systemName()}>
        <ToggleRow item="windowsSearch" icon={Search} checked={v.windowsSearch} onToggle={() => a.toggle('windows_search_apps', v.windowsSearch)} />
      </Group>
      <ChoiceGroup item="clipboardMode" icon={ClipboardList} options={CLIPBOARD_OPTIONS} value={v.clipboardMode} onChange={a.setClipboardMode} columns={3} />
      <ShowHotkeyGroup values={v} actions={a} />
      <ChoiceGroup item="panicHotkey" icon={EyeOff} options={PANIC_HOTKEY_OPTIONS} value={v.panicHotkey} onChange={a.setPanicHotkey} columns={3} />
      <ChoiceGroup item="tcpipOnExit" icon={ShieldCheck} options={TCPIP_EXIT_OPTIONS} value={v.tcpipOnExit} onChange={a.setTcpipOnExit} columns={3} />
      <Group title={t('setup.title')}>
        <div className="flex items-center justify-between gap-3 px-3.5 py-3">
          <p className="text-[11.5px] leading-[16px] text-muted-foreground">{t('setup.settings_desc')}</p>
          <Button variant="outline" size="sm" onClick={openSetup}>{t('setup.open')}</Button>
        </div>
      </Group>
      <Group title={t('settings.cihaz_hafizasi')}>
        <ToggleRow
          item="rememberDevices"
          icon={ShieldCheck}
          checked={v.rememberDevices}
          onToggle={() => a.toggle('remember_devices', v.rememberDevices)}
          detail={t('settings.kapatirsaniz_yeni_eslesen_cihazlar')}
        />
      </Group>
      <GpuGroup />
    </Page>
  );
}
