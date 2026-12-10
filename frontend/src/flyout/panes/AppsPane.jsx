// The Apps tab: search, open windows, suggestions, pinned, everything (grid or list with a letter rail). Search ranking,
// usage, pins and hidden apps are the launcher's own (taskbar/launcher), so both surfaces agree.
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGrid, List, Search, X } from 'lucide-react';
import { fetchAppList, getCachedApp } from '../../desktop/appRegistry.js';
import { appId, appName, decayedScore, groupByLetter, rankApps } from '../../taskbar/launcher/launcherModel.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { useWindowStore } from '../../window/windowStore.js';
import AppIcon from '../../ui/AppIcon.jsx';
import { MenuItem, MenuSurface } from '../../ui/Menu.jsx';
import { useDismiss } from '../../lib/useDismiss.js';
import { isImeKey } from '../../lib/ime.js';
import { subscribeToBackendEvents } from '../../events/eventStream.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { openFromPanel } from '../openFromPanel.js';
import { canLink, createShortcut } from '../../links/appLinks.js';

const SUGGESTED = 5;
const COLUMNS = 5;

function useApps() {
  const [apps, setApps] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => fetchAppList({ force: true }).then((list) => alive && setApps(list)).catch(() => {});
    load();
    // A new phone, or the backend coming back: the list may be another one.
    const stop = subscribeToBackendEvents((event) => {
      if (event.type === 'device_connected' || event.type === '__stream_open') load();
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return apps;
}

export default function AppsPane() {
  const apps = useApps();
  const search = useFlyoutStore((s) => s.search);
  const query = useDeferredValue(search.trim());
  const windows = useWindowStore((s) => s.windows);
  const { favorites, hidden, usage, view, setView } = useLauncherStore();
  const [menu, setMenu] = useState(null);
  const input = useRef(null);
  const tab = useFlyoutStore((s) => s.tab);

  useEffect(() => {
    if (tab === 'apps') input.current?.focus({ preventScroll: true });
  }, [tab]);

  const visible = useMemo(() => apps.filter((app) => !hidden.includes(appId(app))), [apps, hidden]);
  const byId = useMemo(() => new Map(apps.map((app) => [appId(app), app])), [apps]);
  const open = useMemo(() => new Set(windows.map((w) => w.package)), [windows]);
  const results = useMemo(
    () => rankApps(visible, query, { usage, favorites: new Set(favorites), open }),
    [visible, query, usage, favorites, open],
  );
  const pinned = favorites.map((id) => byId.get(id)).filter(Boolean);
  const suggested = useMemo(() => {
    const now = Date.now();
    return visible
      .filter((app) => !open.has(appId(app)) && !favorites.includes(appId(app)) && usage[appId(app)])
      .sort((a, b) => decayedScore(usage[appId(b)], now) - decayedScore(usage[appId(a)], now))
      .slice(0, SUGGESTED);
  }, [visible, open, favorites, usage]);

  const actions = {
    open: (app, where) => openFromPanel(app, where),
    menu: (event, app) => {
      event.preventDefault();
      setMenu({ app, x: event.clientX, y: event.clientY });
    },
  };

  return (
    <div className="flex h-full flex-col">
      <SearchField inputRef={input} results={results} onOpen={actions.open} />
      {query ? (
        <Results results={results} query={query} actions={actions} />
      ) : (
        <Browse
          windows={windows}
          suggested={suggested}
          pinned={pinned}
          all={visible}
          view={view}
          onView={setView}
          actions={actions}
        />
      )}
      {menu && <AppMenu {...menu} pinned={favorites.includes(appId(menu.app))} onClose={() => setMenu(null)} onOpen={actions.open} />}
    </div>
  );
}

function SearchField({ inputRef, results, onOpen }) {
  const search = useFlyoutStore((s) => s.search);
  const { setSearch } = useFlyoutStore.getState();
  const onKeyDown = (event) => {
    if (isImeKey(event)) return;
    if (event.key === 'Enter' && results[0]) onOpen(results[0], event.shiftKey ? 'phone' : 'pc');
    else if (event.key === 'ArrowDown') document.querySelector('[data-result]')?.focus();
  };
  return (
    <div className="shrink-0 px-3 py-2.5">
      <div className="flex h-9 items-center gap-2 rounded-md border border-border bg-popover px-2.5 focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('flyout.uygulama_ara')}
          aria-label={t('flyout.uygulama_ara')}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground"
        />
        {search && (
          <button type="button" aria-label={t('flyout.aramayi_temizle')} onClick={() => { setSearch(''); inputRef.current?.focus(); }} className="cursor-pointer text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/** The typed letters stand out in the name. */
function Highlighted({ text, query }) {
  const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (at < 0) return text;
  return <>{text.slice(0, at)}<b className="font-bold">{text.slice(at, at + query.length)}</b>{text.slice(at + query.length)}</>;
}

function Row({ app, actions, query, ...props }) {
  return (
    <button
      type="button"
      onClick={() => actions.open(app, 'pc')}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); actions.open(app, 'phone'); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.nextElementSibling?.focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.currentTarget.previousElementSibling?.focus(); }
      }}
      onContextMenu={(e) => actions.menu(e, app)}
      className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-[12px] outline-none [content-visibility:auto] [contain-intrinsic-size:auto_36px] hover:bg-accent focus-visible:bg-accent"
      {...props}
    >
      <AppIcon pkg={appId(app)} displayName={appName(app)} size={24} />
      <span className="min-w-0 flex-1 truncate">{query ? <Highlighted text={appName(app)} query={query} /> : appName(app)}</span>
    </button>
  );
}

function Tile({ app, actions, badge, ...props }) {
  return (
    <button
      {...props}
      type="button"
      onClick={() => actions.open(app, 'pc')}
      onContextMenu={(e) => actions.menu(e, app)}
      title={appName(app)}
      aria-label={badge ? `${appName(app)} · ${badge.label}` : appName(app)}
      className="flex w-full min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md py-1.5 outline-none [content-visibility:auto] [contain-intrinsic-size:auto_60px] hover:bg-accent focus-visible:bg-accent"
    >
      <span className="relative">
        <AppIcon pkg={appId(app)} displayName={appName(app)} size={32} />
        {badge && <span aria-hidden="true" className="absolute -bottom-1 -right-1 rounded-full border border-border bg-popover px-1 text-[8px] font-bold leading-3">{badge.mark}</span>}
      </span>
      <span className="w-full truncate px-0.5 text-center text-[10.5px]">{appName(app)}</span>
    </button>
  );
}

function Results({ results, query, actions }) {
  return (
    <div className="dex-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {results.map((app) => <Row key={appId(app)} data-result app={app} query={query} actions={actions} />)}
      {!results.length && <p className="px-3 py-8 text-center text-[11.5px] text-muted-foreground">{t('flyout.bulunamadi', { query })}</p>}
    </div>
  );
}

function Section({ title, right, children }) {
  return (
    <section className="mb-3">
      <div className="flex h-6 items-center justify-between px-1">
        <h2 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

const Grid = ({ children }) => <div className="grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }}>{children}</div>;

function Browse({ windows, suggested, pinned, all, view, onView, actions }) {
  const scroller = useRef(null);
  const groups = useMemo(() => groupByLetter(all), [all]);
  const jump = (key) => scroller.current?.querySelector(`[data-letter="${key}"]`)?.scrollIntoView({ block: 'start' });
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} className="dex-scroll h-full overflow-y-auto pb-2 pl-2 pr-6">
        {windows.length > 0 && (
          <Section title={`${t('flyout.acik')} · ${windows.length}`}>
            <Grid>
              {windows.map((win) => (
                <Tile
                  key={win.id}
                  app={getCachedApp(win.package) || { package: win.package, display_name: win.title }}
                  actions={actions}
                  badge={win.handoffToPhone ? { mark: '📱', label: t('flyout.telefonda') } : null}
                />
              ))}
            </Grid>
          </Section>
        )}
        {suggested.length > 0 && (
          <Section title={t('flyout.onerilen')}><Grid>{suggested.map((app) => <Tile key={appId(app)} app={app} actions={actions} />)}</Grid></Section>
        )}
        {pinned.length > 0 && (
          <Section title={t('flyout.sabitlenmis')}><Grid>{pinned.map((app) => <Tile key={appId(app)} app={app} actions={actions} />)}</Grid></Section>
        )}
        <Section
          title={t('flyout.tum_uygulamalar')}
          right={(
            <span className="flex gap-0.5">
              {[['grid', LayoutGrid, t('flyout.izgara')], ['list', List, t('flyout.liste')]].map(([id, Icon, label]) => (
                <button key={id} type="button" aria-label={label} data-tooltip={label} data-tooltip-align="end" aria-pressed={view === id} onClick={() => onView(id)}
                  className={cn('flex size-5 cursor-pointer items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-ring', view === id ? 'bg-accent' : 'text-muted-foreground hover:text-foreground')}>
                  <Icon className="size-3.5" />
                </button>
              ))}
            </span>
          )}
        >
          {view === 'list' ? groups.map((group) => (
            <div key={group.key} data-letter={group.key}>
              {group.apps.map((app) => <Row key={appId(app)} app={app} actions={actions} />)}
            </div>
          )) : (
            <Grid>
              {groups.flatMap((group) => group.apps.map((app, i) => (
                <Tile key={appId(app)} data-letter={i === 0 ? group.key : undefined} app={app} actions={actions} />
              )))}
            </Grid>
          )}
        </Section>
      </div>
      <nav aria-label={t('flyout.harf_rayi')} className="absolute inset-y-1 right-0.5 flex w-4 flex-col items-center justify-center">
        {groups.map((group) => (
          <button key={group.key} type="button" onClick={() => jump(group.key)} className="min-h-0 flex-1 cursor-pointer text-[9px] font-semibold leading-none text-muted-foreground hover:text-foreground" style={{ maxHeight: 14 }}>
            {group.key}
          </button>
        ))}
      </nav>
    </div>
  );
}

function AppMenu({ app, x, y, pinned, onClose, onOpen }) {
  const surface = useRef(null);
  useDismiss(onClose, { inside: [surface], closeOn: ['blur', 'wheel'] });
  const { toggleFavorite, toggleHidden } = useLauncherStore.getState();
  const run = (action) => () => { onClose(); action(); };
  return createPortal(
    <MenuSurface surfaceRef={surface} className="fixed z-50 w-48" style={{ left: Math.min(x, window.innerWidth - 200), top: Math.min(y, window.innerHeight - 220) }}>
      <MenuItem label={t('flyout.pencerede_ac')} onClick={run(() => onOpen(app, 'pc'))} />
      <MenuItem label={t('flyout.telefonda_ac')} onClick={run(() => onOpen(app, 'phone'))} />
      <MenuItem label={pinned ? t('flyout.sabitlemeyi_kaldir') : t('flyout.sabitle')} onClick={run(() => toggleFavorite(appId(app)))} />
      <MenuItem label={t('flyout.listeden_gizle')} onClick={run(() => toggleHidden(appId(app)))} />
      {canLink(app.package) && (
        <>
          <MenuItem label={t('links.add_to_desktop')} onClick={run(() => createShortcut(app, 'desktop'))} />
          <MenuItem label={t('links.add_to_start')} onClick={run(() => createShortcut(app, 'start'))} />
        </>
      )}
    </MenuSurface>,
    document.body,
  );
}
