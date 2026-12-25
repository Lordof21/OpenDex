// The settings most people ever touch, on one page. Everything else is one switch away (SettingsPanel `advanced`): nothing is
// lost, search finds it all and opens it. Which settings are here: settingsModel.BASIC_ITEMS.
import React from 'react';
import { Activity, BatteryCharging, ClipboardList, Monitor, Moon, Palette, Scale, SlidersHorizontal, Sparkles, Speaker, Sun, Type, Wifi } from 'lucide-react';
import Button from '../../ui/Button.jsx';
import { ChoiceGroup, Group, Page, ToggleRow } from '../controls.jsx';
import CaptureFoldersGroup from '../CaptureFoldersGroup.jsx';
import PhoneAppGroup from '../PhoneAppGroup.jsx';
import WindowsGroup from '../WindowsGroup.jsx';
import { CloseActionGroup, LanguageGroup, ShowHotkeyGroup } from '../ShellGroups.jsx';
import { AUDIO_ROUTE_ICONS, AUDIO_ROUTE_OPTIONS } from './stream.jsx';
import { CLIPBOARD_OPTIONS, DPI_OPTIONS, PROFILES, THEME_OPTIONS, activeProfileId } from '../settingsModel.js';
import { t } from '../../i18n/index.js';

const PROFILE_ICONS = { balanced: Scale, clarity: Sparkles, battery: BatteryCharging, lowdata: Wifi };
const THEME_ICONS = { light: Sun, dark: Moon };

export function BasicSection({ ctl, go, onAdvanced }) {
  const { live, values: v, actions: a } = ctl;
  const profileId = activeProfileId(live);
  return (
    <Page icon={SlidersHorizontal} title={t('settings.basic_title')} subtitle={t('settings.basic_lead')}>
      <ChoiceGroup
        item="profiles"
        icon={Activity}
        options={PROFILES.map((p) => ({ value: p.id, label: p.label, description: p.description, tag: p.tagline }))}
        optionIcons={PROFILE_ICONS}
        value={profileId}
        onChange={(id) => a.applyPatch(PROFILES.find((p) => p.id === id).patch)}
        columns={2}
        readout={profileId === 'custom' ? t('settings.ozel_ayar') : undefined}
      />
      <ChoiceGroup item="customDpi" icon={Type} options={DPI_OPTIONS} value={v.dpi} onChange={a.setDpi} columns={3} />
      <ChoiceGroup item="audioRoute" icon={Speaker} options={AUDIO_ROUTE_OPTIONS} optionIcons={AUDIO_ROUTE_ICONS} value={v.audioRoute} onChange={a.setAudioRoute} columns={3} />
      <ChoiceGroup item="clipboardMode" icon={ClipboardList} options={CLIPBOARD_OPTIONS} value={v.clipboardMode} onChange={a.setClipboardMode} columns={3} />
      <Group>
        <ToggleRow item="autoConnect" icon={Wifi} checked={v.autoConnect} onToggle={() => a.toggle('auto_connect_wireless', v.autoConnect)} />
        <ToggleRow item="dimPhone" icon={Monitor} checked={v.dimPhone} onToggle={() => a.toggle('screen_off_while_mirroring', v.dimPhone)} />
      </Group>
      <WindowsGroup values={v} actions={a} onApps={() => go('notifications', 'windowsNotificationsLevel')} />
      <PhoneAppGroup only="app" />
      <CloseActionGroup />
      <ChoiceGroup item="theme" icon={Palette} options={THEME_OPTIONS} optionIcons={THEME_ICONS} value={v.theme} onChange={a.setTheme} columns={2} />
      <LanguageGroup />
      <ShowHotkeyGroup values={v} actions={a} />
      <CaptureFoldersGroup />
      <Button variant="outline" size="lg" className="w-full" onClick={onAdvanced}>{t('settings.advanced_show')}</Button>
    </Page>
  );
}
