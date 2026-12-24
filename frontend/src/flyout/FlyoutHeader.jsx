// The same on every tab: which phone, over what link, the one primary action (DeX) and the ⋯ menu.
import React, { useRef, useState } from 'react';
import { ChevronDown, Coffee, Download, Ellipsis, LayoutDashboard, Power, Settings, Settings2, Smartphone, Unplug } from 'lucide-react';
import { useSystemStore } from '../state/systemStore.js';
import { useUpdatesStore } from '../updates/updatesStore.js';
import { hasUpdateBadge } from '../updates/updatesModel.js';
import { MenuItem, MenuSeparator, MenuSurface } from '../ui/Menu.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { useDismiss } from '../lib/useDismiss.js';
import { invokeShell } from '../lib/tauriShell.js';
import { api } from '../lib/api.js';
import { usePortExitStore } from '../devices/wifiSafety/portExitStore.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { UPDATES_PACKAGE } from '../window/updatesWindow.js';
import { useFlyoutStore } from './flyoutStore.js';
import { sendCommand } from './desktopMirror.js';
import { useCloseAction } from '../shell/closeAction.js';
import { headerLine } from './flyoutModel.js';
import { motion } from 'framer-motion';

/** The same question the desktop asks about the open 5555 port, then the session ends. */
async function disconnectPhone() {
  if (!(await usePortExitStore.getState().ask())) return;
  await api.post('/api/device/disconnect').catch(() => {});
}

export default function FlyoutHeader() {
  const connectionState = useSystemStore((s) => s.connectionState);
  const device = useSystemStore((s) => s.activeDevice);
  const battery = useSystemStore((s) => s.batteryInfo?.level);
  const linkWeak = useSystemStore((s) => s.linkWeak);
  const desktopVisible = useFlyoutStore((s) => s.desktopVisible);
  // The Phone tab has its own battery line.
  const onPhoneTab = useFlyoutStore((s) => s.tab === 'phone');
  const line = headerLine({ connectionState, device, battery: onPhoneTab ? null : battery, linkWeak });
  const connected = connectionState === 'connected';

  const toggleDesktop = () => {
    if (desktopVisible) invokeShell('hide_desktop');
    else sendCommand({ type: 'enterDesktop' });
  };

  return (
    <header className="relative flex h-[52px] shrink-0 items-center gap-3 px-3">
      <motion.div layoutId="nav-devices" style={{ borderRadius: 999 }} className="relative flex size-9 shrink-0 items-center justify-center bg-card shadow-xs ring-1 ring-border/70">
        <Smartphone className="size-[17px]" strokeWidth={1.8} />
        <span className={cn('absolute bottom-0 right-0 size-[9px] rounded-full ring-2 ring-background', line.dot)} />
      </motion.div>
      <button
        type="button"
        onClick={() => useFlyoutStore.getState().setView('devices')}
        data-tooltip={t('flyout.telefonlar')}
        data-tooltip-position="bottom"
        className="-ml-1 min-w-0 flex-1 cursor-pointer rounded-xl px-1.5 py-0.5 text-left outline-none transition-colors hover:bg-accent/45 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-1 text-[13px] font-semibold leading-5">
          <span className="truncate">{line.title}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} />
        </span>
        <span className={cn('block truncate text-[11px] leading-4', line.warning ? 'text-warning' : 'text-muted-foreground')} aria-live="polite">{line.sub}</span>
      </button>

      {connected && (
        <button
          type="button"
          onClick={toggleDesktop}
          data-tooltip={desktopVisible ? t('flyout.dexten_cik_ipucu') : t('flyout.dexe_gec_ipucu')}
          data-tooltip-position="bottom"
          data-tooltip-align="end"
          data-tooltip-wrap
          aria-keyshortcuts="Control+D"
          className={cn(
            'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]',
            desktopVisible ? 'bg-card shadow-xs ring-1 ring-border/70 hover:bg-accent/45' : 'bg-primary text-primary-foreground hover:bg-primary/90',
          )}
        >
          <LayoutDashboard className="size-[15px]" />
          {desktopVisible ? t('flyout.dexten_cik') : t('flyout.dexe_gec')}
        </button>
      )}
      {/* The settings of every window and of the phone: beside the panel's own menu, not among one app's buttons. */}
      <div className="-ml-1 flex shrink-0 items-center gap-0.5">
        <IconButton label={t('flyout.tum_pencere_ayarlari')} shape="full" tooltipPosition="bottom" tooltipAlign="end" onClick={() => useFlyoutStore.getState().setView('settings')}>
          <Settings />
        </IconButton>
        <MoreMenu connected={connected} />
      </div>
    </header>
  );
}

function MoreMenu({ connected }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const hasUpdate = useUpdatesStore((s) => hasUpdateBadge(s.snap));
  const quitOnClose = useCloseAction((s) => s.action === 'quit');
  useDismiss(() => setOpen(false), { inside: [wrap], enabled: open, closeOn: ['blur'] });
  const pick = (action) => () => {
    setOpen(false);
    action();
  };
  const toggleQuitOnClose = () => useCloseAction.getState().choose(quitOnClose ? 'tray' : 'quit');

  return (
    <div ref={wrap} className="relative">
      {/* The header is the top of the window: a tooltip opening upwards would be cut off. */}
      <IconButton label={t('flyout.diger')} shape="full" tooltip={!open} tooltipPosition="bottom" tooltipAlign="end" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Ellipsis />
      </IconButton>
      {open && (
        <MenuSurface className="absolute right-0 top-9 z-50 w-56">
          <MenuItem icon={<Settings2 className="size-3.5" />} label={t('flyout.tum_ayarlar')} onClick={pick(() => invokeShell('show_desktop', { view: 'settings' }))} />
          <MenuItem
            icon={<Download className="size-3.5" />}
            label={t('common.guncellemeler')}
            right={hasUpdate && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
            onClick={pick(() => sendCommand({ type: 'openOnDesktop', package: UPDATES_PACKAGE }))}
          />
          {connected && <MenuItem icon={<Unplug className="size-3.5" />} label={t('flyout.baglantiyi_kes')} onClick={pick(disconnectPhone)} />}
          <MenuSeparator />
          <MenuItem label={t('flyout.carpiyla_cik')} active={quitOnClose} aria-checked={quitOnClose} onClick={toggleQuitOnClose} />
          <MenuItem icon={<Coffee className="size-3.5" />} label={t('shell.wait')} onClick={pick(() => invokeShell('quit_app', { standby: true }))} />
          <MenuItem icon={<Power className="size-3.5" />} label={t('flyout.opendexten_cik')} destructive onClick={pick(() => invokeShell('quit_app', { standby: false }))} />
        </MenuSurface>
      )}
    </div>
  );
}
