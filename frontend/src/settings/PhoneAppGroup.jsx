// OpenDeX's own phone app in Settings: whether it is there and fits, what each paired phone may do, and how to get rid of it. The
// basic page shows its first row only (`only="app"`): a state with one button, not a setting.
import React, { useEffect, useState } from 'react';
import { ImagePlus, Keyboard, LockOpen, MessageSquareReply, MousePointer2, Power, Smartphone } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { stateLine } from '../devices/companionModel.js';
import { useCompanionStore } from '../devices/companionStore.js';
import PhonePairQr from '../devices/PhonePairQr.jsx';
import { invokeShell } from '../lib/tauriShell.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { Callout, Group, ToggleRow, useSettingsUi } from './controls.jsx';
import { updateSettings, useLiveSettings } from './liveSettings.js';

export default function PhoneAppGroup({ only }) {
  const status = useCompanionStore((s) => s.status);
  if (!status?.supported) return null;
  if (only === 'app') return <Group><AppRow status={status} /></Group>;
  return (
    <Group title={t('companion.name')}>
      <AppRow item="phoneApp" status={status} />
      {status.phones.map((phone, index) => <PhoneRow key={phone.phone} item={index === 0 ? 'phoneControl' : undefined} phone={phone} />)}
      {status.installed && <RepliesRow on={status.reply_access} />}
      {status.installed && <SavedRow item="phoneOverLock" icon={LockOpen} field="phone_over_lock" />}
      {status.installed && <SavedRow item="phoneTyping" icon={Keyboard} field="phone_direct_typing" />}
      {status.phones.length > 0 && <ShellRow item="phonePick" icon={ImagePlus} read="file_dialog_enabled" write="set_file_dialog_enabled" />}
      {status.phones.length > 0 && <ShellRow item="phoneAutostart" icon={Power} read="remote_autostart" write="set_remote_autostart" />}
      <QrRow />
      {status.installed && <RemoveRow />}
    </Group>
  );
}

function AppRow({ item, status }) {
  const { flashId } = useSettingsUi();
  const { start, show } = useCompanionStore.getState();
  const { words, press, label } = stateLine(status);
  return (
    <div data-setting-id={item} className={cn('flex items-center gap-3 px-3.5 py-3 transition-colors', item && flashId === item && 'settings-flash')}>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
        <Smartphone className="size-4" strokeWidth={1.9} />
      </span>
      <p className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold leading-[17px] text-foreground">
          {t('companion.name')}{status.installed && ` ${status.installed.version_name}`}
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-[16px] text-muted-foreground">{words}</span>
      </p>
      {press && <Button size="sm" onClick={press === 'start' ? start : show}>{label}</Button>}
    </div>
  );
}

function PhoneRow({ item, phone }) {
  const { allow, cut } = useCompanionStore.getState();
  const line = phone.line === 'usb' ? t('companion.on_usb') : t('companion.on_wifi');
  return (
    <div>
      <ToggleRow
        item={item}
        icon={MousePointer2}
        title={t('companion.allow_phone', { name: phone.name || phone.model })}
        description={phone.connected ? line : t('companion.not_connected')}
        checked={phone.control}
        onToggle={() => allow(phone.phone, !phone.control)}
      />
      {phone.connected && (
        <Button size="xs" variant="outline" className="mb-3 ml-[3.6rem]" onClick={() => cut(phone.phone)}>{t('companion.cut')}</Button>
      )}
    </div>
  );
}

function RepliesRow({ on }) {
  return <ToggleRow item="phoneReplies" icon={MessageSquareReply} checked={on} onToggle={() => useCompanionStore.getState().allowReplies(!on)} />;
}
function SavedRow({ item, icon, field }) {
  const on = useLiveSettings()?.[field] === true;
  const toggle = () => { updateSettings({ [field]: !on }).catch(() => {}); };    // a failed save takes the switch back
  return <ToggleRow item={item} icon={icon} checked={on} onToggle={toggle} />;
}

/** A choice that the desktop shell keeps. Where there is none, or not this one, the row is not there. */
function ShellRow({ item, icon, read, write }) {
  const [on, setOn] = useState(null);
  useEffect(() => { invokeShell(read).then(setOn); }, [read]);
  if (on === null) return null;
  const toggle = async () => setOn((await invokeShell(write, { on: !on })) ?? on);
  return <ToggleRow item={item} icon={icon} checked={on} onToggle={toggle} />;
}

/** For a phone that never sees a cable. The code is asked for when it is wanted, and ends when the row closes. */
function QrRow() {
  const [open, setOpen] = useState(false);
  const { flashId } = useSettingsUi();
  return (
    <div data-setting-id="phoneQr" className={cn('px-3.5 py-2.5 transition-colors', flashId === 'phoneQr' && 'settings-flash')}>
      {open
        ? <PhonePairQr onClose={() => setOpen(false)} />
        : <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('companion.qr_title')}</Button>}
    </div>
  );
}

function RemoveRow() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    await useCompanionStore.getState().remove();
    setBusy(false);
    setAsking(false);
  };
  if (!asking) {
    return <div className="px-3.5 py-2.5"><Button size="sm" variant="destructive-ghost" onClick={() => setAsking(true)}>{t('companion.remove')}</Button></div>;
  }
  return (
    <div className="p-2">
      <Callout tone="warn" title={t('companion.remove_ask')}>
        {t('companion.remove_hint')}
        <span className="mt-2 flex gap-2">
          <Button size="sm" variant="destructive" loading={busy} onClick={remove}>{t('companion.remove')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>{t('common.vazgec')}</Button>
        </span>
      </Callout>
    </div>
  );
}
