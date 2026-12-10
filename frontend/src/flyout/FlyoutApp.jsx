// The tray quick panel's page (`/?flyout=1`): header, three tabs, detail views, keyboard. Phone data comes straight from
// the backend; windows are mirrored from the main window (desktopMirror.js).
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AppWindow, ChevronLeft, LayoutGrid, Smartphone } from 'lucide-react';
import { ensureApiToken } from '../lib/apiToken.js';
import { connectEventStream } from '../events/eventStream.js';
import { useSystemStore } from '../state/systemStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { useDeviceHubStore } from '../devices/deviceHubStore.js';
import { useUpdatesStore } from '../updates/updatesStore.js';
import { useLiveSettings } from '../settings/liveSettings.js';
import { EmbeddedPanel } from '../taskbar/PanelShell.jsx';
import { DeviceCenter } from '../taskbar/DeviceCenter.jsx';
import { QuickSettings } from '../taskbar/QuickSettings.jsx';
import WifiSafetyDialog from '../devices/wifiSafety/WifiSafetyDialog.jsx';
import PortExitDialog from '../devices/wifiSafety/PortExitDialog.jsx';
import LaunchBanner from './LaunchBanner.jsx';
import Toasts from '../ui/Toasts.jsx';
import AppIcon from '../ui/AppIcon.jsx';
import { UnderlineTabs } from '../ui/UnderlineTabs.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { invokeShell, listenShell } from '../lib/tauriShell.js';
import { t } from '../i18n/index.js';
import { TABS, useFlyoutStore } from './flyoutStore.js';
import { askForState, connectDesktopMirror, sendCommand } from './desktopMirror.js';
import { DESKTOP_VISIBLE_EVENT, PANEL_VISIBILITY_EVENT } from './protocol.js';
import { needsAttention, targetWindow } from './flyoutModel.js';
import FlyoutHeader from './FlyoutHeader.jsx';
import PhonePane from './panes/PhonePane.jsx';
import AppsPane from './panes/AppsPane.jsx';
import WindowPane from './panes/WindowPane.jsx';
import MediaView from './panes/MediaView.jsx';

const hide = () => invokeShell('flyout_hide');
const isTextField = (el) => el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable;

/** What every opening re-reads: the panel was not watching while it was hidden. */
function refresh() {
  const system = useSystemStore.getState();
  if (system.connectionState !== 'connected') return;
  system.fetchBatteryInfo();
  system.fetchHardwareStates();
  system.fetchVolumeStreams();
}

/** True once the backend answered and the token is in hand. */
function useFlyoutSession() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    // "Add a phone" belongs to the main window: it has the pairing wizard and the room for it.
    useDeviceHubStore.setState({ openConnectDialog: (mode) => sendCommand({ type: 'connect', mode }) });
    const stopMirror = connectDesktopMirror();
    const stopVisibility = listenShell(PANEL_VISIBILITY_EVENT, (visible) => {
      const panel = useFlyoutStore.getState();
      if (!visible) {
        document.activeElement?.blur();   // no focus ring waiting on the next opening
        panel.hidden();
        return;
      }
      panel.shown();
      askForState();
      refresh();
      invokeShell('desktop_visible').then((value) => panel.setDesktopVisible(Boolean(value)));
    });
    const stopDesktop = listenShell(DESKTOP_VISIBLE_EVENT, (visible) => useFlyoutStore.getState().setDesktopVisible(Boolean(visible)));
    // The panel's page loads with the app, usually before the backend is up: without the token the event stream would
    // only knock and be refused, so wait for it first.
    (async () => {
      while (alive && !(await ensureApiToken())) await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!alive) return;
      connectEventStream();
      useUpdatesStore.getState().load();
      setReady(true);
    })();
    return () => {
      alive = false;
      stopMirror();
      stopVisibility();
      stopDesktop();
    };
  }, []);
  return ready;
}

function onKeyDown(event) {
  const panel = useFlyoutStore.getState();
  const connected = useSystemStore.getState().connectionState === 'connected';
  const command = event.ctrlKey || event.metaKey;
  if (event.key === 'Escape') {
    if (!event.defaultPrevented && !panel.back()) hide();
    return;
  }
  if (!connected) return;
  if (command && ['1', '2', '3'].includes(event.key)) {
    panel.setTab(TABS[Number(event.key) - 1]);
  } else if (command && event.key === 'Tab') {
    panel.setTab(TABS[(TABS.indexOf(panel.tab) + (event.shiftKey ? TABS.length - 1 : 1)) % TABS.length]);
  } else if (command && event.key.toLowerCase() === 'd') {
    if (panel.desktopVisible) invokeShell('hide_desktop');
    else sendCommand({ type: 'enterDesktop' });
  } else if (!command && !event.altKey && event.key.length === 1 && event.key !== ' ' && !panel.view && !isTextField(event.target)) {
    // Type to search from anywhere: the letter that started it belongs to the query.
    const before = panel.tab === 'apps' ? panel.search : '';
    panel.setTab('apps');
    panel.setSearch(before + event.key);
  } else {
    return;
  }
  event.preventDefault();
}

export default function FlyoutApp() {
  useLiveSettings(useFlyoutSession());
  const connectionState = useSystemStore((s) => s.connectionState);
  const tab = useFlyoutStore((s) => s.tab);
  const view = useFlyoutStore((s) => s.view);
  const connected = connectionState === 'connected';
  const root = useRef(null);

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <EmbeddedPanel.Provider value>
      <div
        ref={root}
        role="dialog"
        aria-label={t('flyout.panel_adi')}
        onContextMenu={(e) => { if (!isTextField(e.target)) e.preventDefault(); }}
        className="relative flex h-screen w-screen select-none flex-col overflow-hidden bg-popover text-popover-foreground"
      >
        <FlyoutHeader />
        <LaunchBanner />
        {view ? <Detail view={view} /> : connected ? <Tabbed tab={tab} /> : <Disconnected />}
        <Toasts />
        <WifiSafetyDialog />
        <PortExitDialog />
      </div>
    </EmbeddedPanel.Provider>
  );
}

function Tabbed({ tab }) {
  const windows = useWindowStore((s) => s.windows);
  const attention = useSystemStore((s) => needsAttention({ battery: s.batteryInfo, thermal: s.thermalLevel, linkWeak: s.linkWeak }));
  const target = targetWindow(windows);
  // Mounted tabs stay mounted: scroll position and search survive switching.
  const [opened, setOpened] = useState(() => new Set([tab]));
  useEffect(() => {
    setOpened((current) => (current.has(tab) ? current : new Set(current).add(tab)));
  }, [tab]);

  const tabs = [
    { id: 'phone', label: t('flyout.telefon'), icon: Smartphone, badge: attention },
    { id: 'apps', label: t('flyout.uygulamalar'), icon: LayoutGrid },
    // The third tab says what it would manage before it is opened.
    target
      ? { id: 'window', label: target.title, icon: <AppIcon pkg={target.package} displayName={target.title} size={14} /> }
      : { id: 'window', label: t('flyout.pencere'), icon: AppWindow },
  ];
  const panes = { phone: PhonePane, apps: AppsPane, window: WindowPane };

  return (
    <>
      <UnderlineTabs
        tabs={tabs}
        active={tab}
        onChange={useFlyoutStore.getState().setTab}
        idPrefix="fly"
        label={t('flyout.panel_adi')}
        className="h-10 shrink-0 border-b border-border/70 px-2"
        tabClassName="h-10 text-[11px]"
      />
      <div className="relative min-h-0 flex-1">
        {TABS.filter((id) => id === tab || opened.has(id)).map((id) => {
          const Pane = panes[id];
          return (
            <motion.div
              key={id}
              role="tabpanel"
              id={`fly-pane-${id}`}
              aria-labelledby={`fly-tab-${id}`}
              hidden={id !== tab}
              initial={false}
              animate={{ opacity: id === tab ? 1 : 0 }}
              className="absolute inset-0"
            >
              <Pane />
            </motion.div>
          );
        })}
      </div>
    </>
  );
}

/** Wi-Fi, Bluetooth, battery and the mixer are the control centre's own pages; media and phones have theirs. */
function Detail({ view }) {
  const { setView } = useFlyoutStore.getState();
  const back = () => setView(null);
  if (view === 'media') return <MediaView onBack={back} />;
  if (view === 'devices') return <DeviceList onBack={back} />;
  return (
    <div className="min-h-0 flex-1 border-t border-border/70 p-1">
      <QuickSettings view={view} onView={(next) => (next === 'main' ? back() : setView(next))} />
    </div>
  );
}

function BackBar({ title, onBack }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 px-2">
      <IconButton label={t('flyout.geri')} size="sm" onClick={onBack}><ChevronLeft /></IconButton>
      <h2 className="text-[12px] font-semibold">{title}</h2>
    </div>
  );
}

function DeviceList({ onBack }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col border-t border-border/70">
      <BackBar title={t('flyout.telefonlar')} onBack={onBack} />
      <div className="min-h-0 flex-1"><DeviceCenter /></div>
    </section>
  );
}

/** No phone: the only job is to connect, so only that is shown. */
function Disconnected() {
  return (
    <AnimatePresence initial={false}>
      <motion.div key="devices" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="min-h-0 flex-1 border-t border-border/70">
        <DeviceCenter />
      </motion.div>
    </AnimatePresence>
  );
}
