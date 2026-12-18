// The tray quick panel's page (`/?flyout=1`). A tab screen has the phone header and three tabs; a sub-screen replaces both
// with its own back bar, so there are never more than two rows of chrome. Phone data comes straight from the backend;
// windows are mirrored from the main window (desktopMirror.js).
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'framer-motion';
import { AppWindow, LayoutGrid, Smartphone } from 'lucide-react';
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
import FlyoutTooltips from '../ui/FlyoutTooltips.jsx';
import AppIcon from '../ui/AppIcon.jsx';
import { PillTabs } from '../ui/PillTabs.jsx';
import { PANE_SHIFT_PX, paneTransition } from '../ui/motion.js';
import { PAGER_EASE, PAGER_MS, Page } from './Pager.jsx';
import { Travels } from '../ui/travel.jsx';
import { SPRING } from './Expandable.jsx';
import { PhoneFootprintView } from '../taskbar/PhoneFootprint.jsx';
import { emitToShell, invokeShell, listenShell } from '../lib/tauriShell.js';
import { createHiddenWebviewTrim } from '../lib/webviewMemory.js';
import { t } from '../i18n/index.js';
import { TABS, useFlyoutStore } from './flyoutStore.js';
import { useLauncherStore } from '../taskbar/launcher/launcherStore.js';
import { askForState, connectDesktopMirror, sendCommand } from './desktopMirror.js';
import { DESKTOP_VISIBLE_EVENT, PANEL_HIDDEN_EVENT, PANEL_VISIBILITY_EVENT } from './protocol.js';
import { needsAttention, targetWindow } from './flyoutModel.js';
import FlyoutHeader from './FlyoutHeader.jsx';
import PhonePane from './panes/PhonePane.jsx';
import AppsPane from './panes/AppsPane.jsx';
import WindowPane from './panes/WindowPane.jsx';
import MediaView from './panes/MediaView.jsx';
import SettingsView from './panes/SettingsView.jsx';

/** Sub-screens that are about this computer, not about the phone: they work without one. */
const WITHOUT_PHONE = ['devices', 'settings'];

const hide = () => invokeShell('flyout_hide');
/** The tab pill moves in step with the pages under it: one gesture, not two. */
const PILL_WITH_PAGE = { duration: PAGER_MS / 1000, ease: PAGER_EASE };
/** Longer than the media cover's flight back into the Phone tab: the other tabs are built only after it has landed. */
const OTHER_TABS_AFTER_MS = 650;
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
    // Closed most of the time: after a minute hidden the engine gives its memory back (lib/webviewMemory.js).
    const memory = createHiddenWebviewTrim();
    const stopVisibility = listenShell(PANEL_VISIBILITY_EVENT, (visible) => {
      const panel = useFlyoutStore.getState();
      if (!visible) {
        document.activeElement?.blur();   // no focus ring waiting on the next opening
        panel.hidden();
        emitToShell('main', PANEL_HIDDEN_EVENT, null);
        memory.hidden();
        return;
      }
      memory.shown();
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
      memory.dispose();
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
  const device = useSystemStore((s) => s.activeDevice);
  const tab = useFlyoutStore((s) => s.tab);
  const view = useFlyoutStore((s) => s.view);
  const visible = useFlyoutStore((s) => s.visible);
  const connected = connectionState === 'connected';
  // A short drop keeps the screens (greyed out) instead of swapping them for the connect page.
  const reconnecting = connectionState === 'reconnecting' && Boolean(device);
  const phone = connected || reconnecting;
  const stranded = Boolean(view) && !phone && !WITHOUT_PHONE.includes(view);
  const shownView = stranded ? null : view;
  const appsView = useLauncherStore((s) => s.view);
  // The phone went away under one of its screens: forget it, or Escape would first close something invisible.
  useEffect(() => {
    if (stranded) useFlyoutStore.getState().setView(null);
  }, [stranded]);
  // The media screen is entered and left by its cover flying between the two places: a screen sliding and fading under it
  // would take the cover with it.
  const previous = useRef(shownView);
  const overCover = shownView === 'media' || previous.current === 'media';
  useEffect(() => { previous.current = shownView; }, [shownView]);
  // Into a sub-screen from the right, back to the tabs from the left; no movement on the first paint.
  const visited = useRef(false);
  if (shownView) visited.current = true;
  const from = shownView ? 1 : visited.current ? -1 : 0;

  // The panel's own shapes (rounder cards, its own tooltips: index.css); its colours follow the chosen kit like every window's.
  // The class sits on <html> so menus portalled to <body> get them too.
  useEffect(() => {
    document.documentElement.classList.add('flyout-mono');
    return () => document.documentElement.classList.remove('flyout-mono');
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <EmbeddedPanel.Provider value>
      <Travels.Provider value={shownView ?? 'tabs'}>
      <MotionConfig reducedMotion="user" transition={SPRING}>
      <div
        role="dialog"
        aria-label={t('flyout.panel_adi')}
        onContextMenu={(e) => { if (!isTextField(e.target)) e.preventDefault(); }}
        className="relative flex h-screen w-screen select-none flex-col overflow-hidden bg-background text-foreground"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {/* One group: what carries a name from one screen to the next is matched across them. */}
          <LayoutGroup id="fly">
          {/* First in the group: just before a screen (or the app list's shape) changes, everyone's place is noted. Without
              it the first element to leave has no "from" and does not travel (the cover, going back). */}
          <motion.span layout layoutDependency={`${shownView}|${appsView}`} aria-hidden="true" className="pointer-events-none absolute size-0" />
          {!shownView && <FlyoutHeader />}
          {!shownView && <LaunchBanner />}
          <motion.div
            key={shownView ?? 'tabs'}
            // Not from zero: what travels into this screen must be seen on its way.
            initial={from && !overCover ? { opacity: 0.35, x: PANE_SHIFT_PX * from } : false}
            animate={{ opacity: 1, x: 0 }}
            transition={paneTransition}
            className="flex min-h-0 flex-1 flex-col"
          >
            {shownView ? (visible ? <Detail view={shownView} /> : null) : phone ? <Tabbed tab={tab} stale={reconnecting} visible={visible} /> : <Disconnected />}
          </motion.div>
          </LayoutGroup>
        </div>
        {/* The header says the link state; islands rise from the bottom, never over it. */}
        <Toasts connection={false} place="bottom" />
        <FlyoutTooltips />
        <WifiSafetyDialog />
        <PortExitDialog />
      </div>
      </MotionConfig>
      </Travels.Provider>
    </EmbeddedPanel.Provider>
  );
}

function Tabbed({ tab, stale, visible }) {
  const windows = useWindowStore((s) => s.windows);
  const attention = useSystemStore((s) => needsAttention({ battery: s.batteryInfo, thermal: s.thermalLevel, linkWeak: s.linkWeak }));
  const target = targetWindow(windows);
  // Mounted tabs stay mounted while visible; when hidden, inactive tabs unmount to free DOM/image memory.
  const [opened, setOpened] = useState(() => new Set([tab]));
  useEffect(() => {
    setOpened((current) => (current.has(tab) ? current : new Set(current).add(tab)));
  }, [tab]);
  useEffect(() => {
    if (!visible) {
      setOpened((current) => (current.size <= 1 && current.has(tab) ? current : new Set([tab])));
      return undefined;
    }
    if (typeof window.requestIdleCallback !== 'function') return undefined;
    // Idle time exists between an animation's frames too, so "when idle" alone would build them in the middle of one.
    let idle = null;
    const timer = setTimeout(() => {
      idle = window.requestIdleCallback(() => setOpened(new Set(TABS)), { timeout: 1200 });
    }, OTHER_TABS_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== null) window.cancelIdleCallback?.(idle);
    };
  }, [visible, tab]);

  const tabs = [
    { id: 'phone', label: t('flyout.telefon'), icon: Smartphone, badge: attention },
    { id: 'apps', label: t('flyout.uygulamalar'), icon: LayoutGrid },
    // The third tab shows which app it would manage.
    { id: 'window', label: t('flyout.pencere'), icon: target ? <AppIcon pkg={target.package} displayName={target.title} size={14} /> : AppWindow },
  ];
  const panes = { phone: PhonePane, apps: AppsPane, window: WindowPane };

  return (
    <>
      <PillTabs
        tabs={tabs}
        active={tab}
        onChange={useFlyoutStore.getState().setTab}
        idPrefix="fly"
        label={t('flyout.panel_adi')}
        className="mx-3"
        transition={PILL_WITH_PAGE}
      />
      {/* React 18 knows no `inert` prop: the attribute is written as a string. */}
      {/* Clipped sideways only (the pages slide): the media cover flies back in from above this box. */}
      <div className={`relative min-h-0 flex-1 [overflow-x:clip] ${stale ? 'opacity-50' : ''}`} inert={stale ? '' : undefined}>
        {TABS.filter((id) => id === tab || opened.has(id)).map((id) => {
          const Body = panes[id];
          return (
            <Page key={id} offset={TABS.indexOf(id) - TABS.indexOf(tab)} role="tabpanel" id={`fly-pane-${id}`} aria-labelledby={`fly-tab-${id}`}>
              <Body />
            </Page>
          );
        })}
      </div>
    </>
  );
}

/** Wi-Fi, Bluetooth, battery and the mixer are the control centre's own pages (with their own back bar); the rest have theirs. */
function Detail({ view }) {
  const { setView, back } = useFlyoutStore.getState();
  const home = () => setView(null);
  if (view === 'media') return <MediaView onBack={home} />;
  if (view === 'settings') return <SettingsView onBack={home} />;
  if (view === 'footprint') {
    return (
      <div className="dex-scroll min-h-0 flex-1 overflow-y-auto p-3">
        <PhoneFootprintView onBack={back} />
      </div>
    );
  }
  if (view === 'devices') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DeviceCenter onBack={home} />
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 px-2 pb-1">
      <QuickSettings view={view} onView={(next) => (next === 'main' ? home() : setView(next))} />
    </div>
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
