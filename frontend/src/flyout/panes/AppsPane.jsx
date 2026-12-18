// The Apps tab: search, suggestions, pinned, everything (grid or list with a letter rail). Open windows live on the Phone tab. Search ranking,
// usage, pins and hidden apps are the launcher's own (taskbar/launcher), so both surfaces agree.
import { useShallow } from 'zustand/react/shallow';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { LayoutGrid, List, Search, X } from 'lucide-react';
import { appId, appName, decayedScore, groupByLetter, rankApps } from '../../taskbar/launcher/launcherModel.js';
import { useLauncherStore } from '../../taskbar/launcher/launcherStore.js';
import { useWindowStore } from '../../window/windowStore.js';
import AppIcon from '../../ui/AppIcon.jsx';
import { MenuItem, MenuSurface } from '../../ui/Menu.jsx';
import { useDismiss } from '../../lib/useDismiss.js';
import { isImeKey } from '../../lib/ime.js';
import { useApps } from '../useApps.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import { openFromPanel } from '../openFromPanel.js';
import { canLink, createShortcut } from '../../links/appLinks.js';
import { CARD } from '../parts.jsx';

const SUGGESTED = 5;
const COLUMNS = 5;

export default function AppsPane() {
  const apps = useApps();
  const search = useFlyoutStore((s) => s.search);
  const query = useDeferredValue(search.trim());
  const windows = useWindowStore((s) => s.windows);
  const { favorites, hidden, usage, view, setView } = useLauncherStore(useShallow((s) => ({ favorites: s.favorites, hidden: s.hidden, usage: s.usage, view: s.view, setView: s.setView })));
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
      <div className="flex h-9 items-center gap-2 rounded-full border border-border/70 bg-card px-3 shadow-xs focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('flyout.uygulama_ara')}
          aria-label={t('flyout.uygulama_ara')}
          className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground"
        />
        {search && (
          <button type="button" aria-label={t('flyout.aramayi_temizle')} onClick={() => { setSearch(''); inputRef.current?.focus(); }} className="-mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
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

/** `travel`: in the full list, this app's icon and name fly from/to their grid places when the view is switched. */
const travel = (part, on, app) => (on ? { layoutId: `${part}-${appId(app)}`, layoutDependency: on } : {});

function Row({ app, actions, query, travels, ...props }) {
  return (
    <motion.button
      layout={query ? 'position' : false}
      layoutDependency={query}
      type="button"
      onClick={() => actions.open(app, 'pc')}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); actions.open(app, 'phone'); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.nextElementSibling?.focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.currentTarget.previousElementSibling?.focus(); }
      }}
      onContextMenu={(e) => actions.menu(e, app)}
      // Skipping off-screen rows clips them, so not where they fly out of the row.
      className={cn('flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 text-left text-[12px] outline-none hover:bg-accent focus-visible:bg-accent', !travels && '[content-visibility:auto] [contain-intrinsic-size:auto_36px]')}
      {...props}
    >
      <motion.span {...travel('app-icon', travels, app)} className="flex shrink-0">
        <AppIcon pkg={appId(app)} displayName={appName(app)} size={24} />
      </motion.span>
      <motion.span {...travel('app-name', travels, app)} layout={travels ? 'position' : false} className="min-w-0 flex-1 truncate">{query ? <Highlighted text={appName(app)} query={query} /> : appName(app)}</motion.span>
    </motion.button>
  );
}

function Tile({ app, actions, travels, ...props }) {
  return (
    <motion.button
      layout="position"
      layoutDependency={travels}
      {...props}
      type="button"
      onClick={() => actions.open(app, 'pc')}
      onContextMenu={(e) => actions.menu(e, app)}
      title={appName(app)}
      aria-label={appName(app)}
      className={cn('flex w-full min-w-0 cursor-pointer flex-col items-center gap-1 rounded-xl py-1.5 outline-none hover:bg-accent focus-visible:bg-accent', !travels && '[content-visibility:auto] [contain-intrinsic-size:auto_72px]')}
    >
      <motion.span {...travel('app-icon', travels, app)} className="flex">
        <AppIcon pkg={appId(app)} displayName={appName(app)} size={32} />
      </motion.span>
      {/* Two lines, so a long name is read instead of cut. */}
      <motion.span {...travel('app-name', travels, app)} layout={travels ? 'position' : false} className="line-clamp-2 w-full break-words px-0.5 text-center text-[11px] leading-[13px]">{appName(app)}</motion.span>
    </motion.button>
  );
}

function Results({ results, query, actions }) {
  return (
    <div className="dex-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-2">
      {results.map((app) => <Row key={appId(app)} data-result app={app} query={query} actions={actions} />)}
      {!results.length && <p className="px-3 py-8 text-center text-[11.5px] text-muted-foreground">{t('flyout.bulunamadi', { query })}</p>}
    </div>
  );
}

function Section({ title, right, shape, children }) {
  return (
    <motion.section layout="position" layoutDependency={shape} className={cn(CARD, 'mb-2 px-1 pb-1 pt-1')}>
      <div className="flex h-6 items-center justify-between px-1.5">
        <h2 className="text-[11.5px] font-semibold text-muted-foreground">{title}</h2>
        {right}
      </div>
      {children}
    </motion.section>
  );
}

const Grid = ({ children }) => <div className="grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }}>{children}</div>;

function Browse({ suggested, pinned, all, view, onView, actions }) {
  const scroller = useRef(null);
  const [switching, setSwitching] = useState(false);
  const switchTimer = useRef(null);
  useEffect(() => () => clearTimeout(switchTimer.current), []);
  const handleView = (next) => {
    if (next === view) return;
    setSwitching(true);
    clearTimeout(switchTimer.current);
    switchTimer.current = setTimeout(() => setSwitching(false), 450);
    onView(next);
  };
  const travels = switching ? view : false;
  const groups = useMemo(() => groupByLetter(all), [all]);
  const shape = `${view}|${suggested.length}|${pinned.length}`;
  const jump = (key) => scroller.current?.querySelector(`[data-letter="${key}"]`)?.scrollIntoView({ block: 'start' });
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} className="no-scrollbar h-full overflow-y-auto px-3 pb-2">
        {suggested.length > 0 && (
          <Section shape={shape} title={t('flyout.onerilen')}><Grid>{suggested.map((app) => <Tile key={appId(app)} app={app} actions={actions} />)}</Grid></Section>
        )}
        {pinned.length > 0 && (
          <Section shape={shape} title={t('flyout.sabitlenmis')}><Grid>{pinned.map((app) => <Tile key={appId(app)} app={app} actions={actions} />)}</Grid></Section>
        )}
        <Section
          shape={shape}
          title={t('flyout.tum_uygulamalar')}
          right={(
            <span className="flex gap-0.5">
              {[['grid', LayoutGrid, t('flyout.izgara')], ['list', List, t('flyout.liste')]].map(([id, Icon, label]) => (
                <button key={id} type="button" aria-label={label} data-tooltip={label} data-tooltip-align="end" aria-pressed={view === id} onClick={() => handleView(id)}
                    className={cn('relative flex size-6 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring', view === id ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {view === id && <motion.span layoutId="apps-view" aria-hidden="true" className="absolute inset-0 bg-primary" style={{ borderRadius: 12 }} />}
                  <Icon className="relative size-3.5" />
                </button>
              ))}
            </span>
          )}
        >
          {view === 'list' ? groups.map((group) => (
            <div key={group.key} data-letter={group.key}>
              {group.apps.map((app) => <Row key={appId(app)} app={app} actions={actions} travels={travels} />)}
            </div>
          )) : (
            <Grid>
              {groups.flatMap((group) => group.apps.map((app, i) => (
                <Tile key={appId(app)} data-letter={i === 0 ? group.key : undefined} app={app} actions={actions} travels={travels} />
              )))}
            </Grid>
          )}
        </Section>
      </div>
      <nav aria-label={t('flyout.harf_rayi')} className="absolute inset-y-1 -right-1 flex w-5 flex-col items-center justify-center">
        {groups.map((group) => (
          <button key={group.key} type="button" onClick={() => jump(group.key)} className="grid min-h-0 w-5 flex-1 cursor-pointer place-items-center rounded-full text-[10px] font-semibold leading-none text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground" style={{ maxHeight: 18 }}>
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
