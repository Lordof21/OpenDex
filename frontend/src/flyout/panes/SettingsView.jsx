// The settings of ALL windows in the tray panel: the same tiles as the taskbar's DeX panel (flyout/settingsParts.jsx) on three
// pages that slide together. What needs room (new custom sizes, the multi-sound card) opens on the desktop.
import React, { useState } from 'react';
import { Frame, Layers, Settings, SlidersHorizontal, Smartphone, Speaker } from 'lucide-react';
import { useSystemStore } from '../../state/systemStore.js';
import { useWindowStore } from '../../window/windowStore.js';
import { updateSettings, useLiveSettings } from '../../settings/liveSettings.js';
import { useVideoCodecs } from '../../state/videoCodecStore.js';
import { PillTabs } from '../../ui/PillTabs.jsx';
import { invokeShell } from '../../lib/tauriShell.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import SubBar from '../SubBar.jsx';
import { PAGER_EASE, PAGER_MS, Page } from '../Pager.jsx';
import { AppearanceRow, BehaviourPage, LinkTile, PicturePage, SwitchGrid } from '../settingsParts.jsx';
import { generalRows, smartResizeOn, systemRows } from '../settingsRows.js';

const PAGES = ['general', 'picture', 'behaviour'];
const openDesktopSettings = () => invokeShell('show_desktop', { view: 'settings' });

export default function SettingsView({ onBack }) {
  const [page, setPage] = useState('general');
  const live = useLiveSettings() || {};
  const codecs = useVideoCodecs();
  const save = (patch) => updateSettings(patch).then(() => true, () => false);
  const apply = (options) => (smartResizeOn(live) ? useWindowStore.getState().applyDynamicResolutionToOpenWindows(options) : undefined);
  const general = generalRows({ live, save, apply, codecs });
  const flip = (row) => {
    row.toggle();
    // Switching "phone screen off" acts at once, like the taskbar panel does.
    if (row.id === 'screen-off') useSystemStore.getState().setDisplayPowerState?.(row.checked);
  };
  const bodies = {
    general: (
      <div className="flex h-full flex-col gap-2 [&>*]:max-h-[78px] [&>*]:min-h-[50px] [&>*]:flex-1 [&>div>button]:h-full">
        <SwitchGrid rows={general.switches} onToggle={flip} className="grid-cols-1" />
        <AppearanceRow />
        <LinkTile icon={Smartphone} morph="footprint" label={t('footprint.baslik')} onClick={() => useFlyoutStore.getState().setView('footprint')} />
        <LinkTile icon={Speaker} label={t('audio_focus.baslik')} external onClick={openDesktopSettings} />
        <LinkTile icon={Settings} label={t('flyout.tum_ayarlar')} external onClick={openDesktopSettings} />
      </div>
    ),
    picture: <PicturePage rows={general.choices} />,
    behaviour: <BehaviourPage rows={systemRows({ live, save })} />,
  };

  return (
    <section aria-label={t('common.ayarlar')} className="flex min-h-0 flex-1 flex-col">
      <SubBar title={t('common.ayarlar')} onBack={onBack} action={<span className="shrink-0 pr-1 text-[11px] text-muted-foreground">{t('taskbar.tum_pencereler')}</span>} />
      <div data-morph-fade className="flex min-h-0 flex-1 flex-col">
        <PillTabs
          idPrefix="fly-set"
          label={t('common.ayarlar')}
          active={page}
          onChange={setPage}
          className="mx-3 mt-1"
          transition={{ duration: PAGER_MS / 1000, ease: PAGER_EASE }}
          tabs={[
            { id: 'general', label: t('taskbar.genel'), icon: SlidersHorizontal },
            { id: 'picture', label: t('common.goruntu'), icon: Frame },
            { id: 'behaviour', label: t('panel.behaviour'), icon: Layers },
          ]}
        />
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {PAGES.map((id) => (
            <Page key={id} offset={PAGES.indexOf(id) - PAGES.indexOf(page)} role="tabpanel" id={`fly-set-pane-${id}`} aria-labelledby={`fly-set-tab-${id}`}>
              <div className="dex-scroll h-full overflow-y-auto px-3 pb-3 pt-2">{bodies[id]}</div>
            </Page>
          ))}
        </div>
      </div>
    </section>
  );
}
