// F1: every shortcut there is. The rows come from the table that recognises them (wmShortcuts.js SHORTCUTS), so the list cannot
// promise a key that does nothing.
import { Keyboard } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import { DialogHead, DIALOG_CARD, DIALOG_PANEL } from '../ui/DialogKit.jsx';
import { useSystemStore } from '../state/systemStore.js';
import { getLiveSettings } from '../settings/liveSettings.js';
import { PANIC_HOTKEY_OPTIONS, SHOW_HOTKEY_OPTIONS } from '../settings/settingsModel.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { SHORTCUTS } from './wmShortcuts.js';

const Keys = ({ keys }) => (
  <span className="flex shrink-0 items-center gap-1">
    {keys.map((key) => <kbd key={key} className="rounded-lg bg-muted px-2 py-1 font-mono text-[11px] font-semibold leading-4 text-foreground">{key}</kbd>)}
  </span>
);

/** A system-wide shortcut the user chose, as keys; null when it is off. */
const chosen = (options, value) => {
  const option = options.find((o) => o.value === value) || options[0];
  return option.value === 'off' ? null : option.label.split(' + ');
};

export default function ShortcutsDialog() {
  const open = useSystemStore((s) => s.shortcutsOpen);
  const close = () => useSystemStore.setState({ shortcutsOpen: false });
  const live = getLiveSettings() || {};
  const anywhere = [
    { label: t('keys.show'), keys: chosen(SHOW_HOTKEY_OPTIONS, live.show_hotkey) },
    { label: t('presence.hotkey_title'), keys: chosen(PANIC_HOTKEY_OPTIONS, live.panic_hotkey) },
  ].filter((row) => row.keys);
  const groups = [
    { id: 'windows', title: t('keys.group_windows'), rows: SHORTCUTS.filter((s) => s.group === 'windows') },
    { id: 'go', title: t('keys.group_go'), rows: SHORTCUTS.filter((s) => s.group === 'go') },
    { id: 'capture', title: t('keys.group_capture'), rows: SHORTCUTS.filter((s) => s.group === 'capture') },
    { id: 'anywhere', title: t('keys.group_anywhere'), rows: anywhere },
  ];
  return (
    <Dialog open={open} onClose={close} label={t('keys.title')} className={cn('flex max-h-full max-w-[760px] flex-col', DIALOG_CARD)}>
      <DialogHead icon={Keyboard} title={t('keys.title')} subtitle={t('keys.lead')} onClose={close} />
      <div className="dex-scroll grid min-h-0 flex-1 gap-3 overflow-y-auto px-3 pb-4 md:grid-cols-2 md:items-start">
        {groups.filter((g) => g.rows.length).map((group) => (
          <section key={group.id} aria-label={group.title}>
            <h3 className="px-2 pb-1.5 text-[11.5px] font-semibold text-muted-foreground">{group.title}</h3>
            <ul className={cn(DIALOG_PANEL, 'divide-y divide-border/60')}>
              {group.rows.map((row) => (
                <li key={row.keys.join()} data-shortcut={row.action} className="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 text-[12.5px] text-foreground">{typeof row.label === 'function' ? row.label() : row.label}</span>
                  <Keys keys={row.keys} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
