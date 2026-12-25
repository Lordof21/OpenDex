// Settings of OpenDeX itself on this computer, shown on the basic page and in their own sections: the X, its start, the system-wide key, the
// interface's language and size.
import React, { useEffect, useState } from 'react';
import { AppWindow, Keyboard, Languages, MonitorSmartphone, PlugZap, Power, X, ZoomIn } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { useSystemStore } from '../state/systemStore.js';
import { useCloseAction } from '../shell/closeAction.js';
import { INTERFACE_SIZES, useInterfaceSizeStore } from '../shell/interfaceSize.js';
import { inTauri } from '../lib/isTauri.js';
import { invokeShell } from '../lib/tauriShell.js';
import { currentLanguage, changeLanguage, describeLanguages, t } from '../i18n/index.js';
import { ChoiceGroup, Group, SETTINGS_CARD, ToggleRow, useSettingsUi } from './controls.jsx';
import { CLOSE_ACTION_OPTIONS, SETTING_ITEMS, SHOW_HOTKEY_OPTIONS } from './settingsModel.js';
import { cn } from '../lib/utils.js';

export function CloseActionGroup() {
  const action = useCloseAction((s) => s.action);
  return <ChoiceGroup item="closeAction" icon={X} options={CLOSE_ACTION_OPTIONS} value={action} onChange={(next) => useCloseAction.getState().choose(next)} columns={3} />;
}

/** Starting with Windows and with the phone (src-tauri/start.rs). Nothing where the system cannot do it. */
export function StartGroup() {
  const [options, setOptions] = useState(null);
  useEffect(() => { invokeShell('start_options').then(setOptions); }, []);
  if (!options) return null;
  const toggle = (name) => async () => setOptions((await invokeShell('set_start_option', { name, on: !options[name] })) ?? options);
  return (
    <Group title={t('start.title')}>
      <ToggleRow item="autostart" icon={Power} checked={options.autostart} onToggle={toggle('autostart')} />
      <ToggleRow item="startWatch" icon={PlugZap} checked={options.watch} onToggle={toggle('watch')} detail={t('start.watch_note')} />
      {options.watch && <ToggleRow item="startOpen" icon={AppWindow} checked={options.open} onToggle={toggle('open')} />}
    </Group>
  );
}

export function ShowHotkeyGroup({ values: v, actions: a }) {
  return (
    <ChoiceGroup item="showHotkey" icon={MonitorSmartphone} options={SHOW_HOTKEY_OPTIONS} value={v.showHotkey} onChange={a.setShowHotkey} columns={3}>
      <Button variant="outline" size="sm" className="mt-2" startIcon={<Keyboard className="size-3.5" />} onClick={() => useSystemStore.setState({ shortcutsOpen: true })}>
        {t('keys.open')}
      </Button>
    </ChoiceGroup>
  );
}

const SIZE_OPTIONS = INTERFACE_SIZES.map((size) => ({ value: String(size), label: `%${size}`, ...(size === 100 ? { tag: t('common.varsayilan') } : {}) }));

/** The desktop app only: a browser has its own zoom. */
export function InterfaceSizeGroup() {
  const size = useInterfaceSizeStore((s) => s.size);
  if (!inTauri()) return null;
  return <ChoiceGroup item="interfaceSize" icon={ZoomIn} options={SIZE_OPTIONS} value={String(size)} onChange={(next) => useInterfaceSizeStore.getState().choose(Number(next))} columns={3} />;
}

/** Choosing a language reloads the page. */
export function LanguageGroup() {
  const { flashId } = useSettingsUi();
  const languages = React.useMemo(() => describeLanguages(), []);
  return (
    <div data-setting-id="language" className={cn(SETTINGS_CARD, 'flex items-center gap-3 px-3.5 py-3 transition-colors', flashId === 'language' && 'settings-flash')}>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true"><Languages className="size-4" strokeWidth={1.8} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold text-foreground">{SETTING_ITEMS.language.title}</span>
        <span className="block text-[11.5px] text-muted-foreground">{SETTING_ITEMS.language.description}</span>
      </span>
      <select
        aria-label={t('settings.language')}
        value={currentLanguage()}
        onChange={(event) => changeLanguage(event.target.value)}
        className="h-10 max-w-[180px] shrink-0 cursor-pointer rounded-full bg-muted px-4 text-[12.5px] font-semibold text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {languages.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
      </select>
    </div>
  );
}
