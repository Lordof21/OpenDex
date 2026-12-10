// The Window tab: manage the focused app window — where it is, its sound, pinned, close — and, one step further, every
// Quick DeX setting for it (the taskbar's DexSettings itself). Actions run in the main window (desktopMirror.js).
import React, { useState } from 'react';
import { AppWindow, Monitor, Smartphone } from 'lucide-react';
import { useWindowStore } from '../../window/windowStore.js';
import { selectAppForWindow, useAudioMixerStore } from '../../state/audioMixerStore.js';
import { DexSettings } from '../../taskbar/DexSettings.jsx';
import AppMixerRow from '../../taskbar/AppMixerRow.jsx';
import AppIcon from '../../ui/AppIcon.jsx';
import Button from '../../ui/Button.jsx';
import { SegmentedControl } from '../../ui/SegmentedControl.jsx';
import { SwitchRow } from '../../ui/Switch.jsx';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { sendCommand } from '../desktopMirror.js';
import { targetWindow } from '../flyoutModel.js';

export default function WindowPane() {
  const windows = useWindowStore((s) => s.windows);
  const [section, setSection] = useState('control');
  const target = targetWindow(windows);

  if (!target) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <AppWindow className="size-12 text-muted-foreground/50" strokeWidth={1.25} />
        <p className="text-[13px] font-semibold">{t('flyout.acik_pencere_yok')}</p>
        <p className="text-[11.5px] text-muted-foreground">{t('flyout.acik_pencere_yok_ipucu')}</p>
        <Button size="sm" onClick={() => useFlyoutStore.getState().setTab('apps')}>{t('flyout.uygulamalara_git')}</Button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-2 p-3 pb-2">
        <TargetCard windows={windows} target={target} />
        <SegmentedControl
          label={t('flyout.pencere')}
          value={section}
          onChange={setSection}
          options={[{ value: 'control', label: t('flyout.kontrol') }, { value: 'settings', label: t('common.ayarlar') }]}
        />
      </div>
      <div className="dex-scroll min-h-0 flex-1 overflow-y-auto">
        {section === 'control' ? <Controls target={target} /> : <DexSettings />}
      </div>
    </div>
  );
}

function TargetCard({ windows, target }) {
  const status = target.handoffToPhone
    ? t('flyout.telefonda')
    : [t('flyout.bilgisayarda'), target.canvasW > 0 && `${Math.round(target.canvasW)}×${Math.round(target.canvasH)}`].filter(Boolean).join(' · ');
  return (
    <div className="flex items-center gap-2.5 rounded-md border border-border/70 bg-muted/50 px-3 py-2">
      <AppIcon pkg={target.package} displayName={target.title} size={32} />
      <span className="min-w-0 flex-1">
        {windows.length > 1 ? (
          <select
            aria-label={t('flyout.pencere_sec')}
            value={target.id}
            onChange={(e) => useWindowStore.getState().focusWindow(e.target.value)}
            className="w-full cursor-pointer truncate bg-transparent text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {windows.map((w) => <option key={w.id} value={w.id}>{w.title}</option>)}
          </select>
        ) : (
          <span className="block truncate text-[13px] font-semibold">{target.title}</span>
        )}
        <span className="block truncate text-[11px] text-muted-foreground">{status}</span>
      </span>
    </div>
  );
}

function Controls({ target }) {
  const app = useAudioMixerStore(selectAppForWindow(target.id));
  const place = (where) => {
    const store = useWindowStore.getState();
    if (where === 'phone' && !target.handoffToPhone) store.handoffWindowToPhone(target.id);
    if (where === 'pc' && target.handoffToPhone) store.reclaimWindow(target.id);
  };
  return (
    <div className="space-y-3 px-3 pb-3">
      <SegmentedControl
        label={t('flyout.konum')}
        value={target.handoffToPhone ? 'phone' : 'pc'}
        onChange={place}
        options={[
          { value: 'pc', label: t('flyout.bilgisayarda'), icon: Monitor },
          { value: 'phone', label: t('flyout.telefonda'), icon: Smartphone },
        ]}
      />
      {app && <AppMixerRow app={app} label={target.title} />}
      <SwitchRow variant="row" title={t('flyout.ustte_tut')} checked={Boolean(target.pinned)} onToggle={() => sendCommand({ type: 'pin', id: target.id })} />
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" onClick={() => sendCommand({ type: 'reveal', id: target.id })}>{t('flyout.one_getir')}</Button>
        <Button size="sm" variant="outline" onClick={() => useWindowStore.getState().closeWindow(target.id)}>{t('flyout.pencereyi_kapat')}</Button>
      </div>
    </div>
  );
}
