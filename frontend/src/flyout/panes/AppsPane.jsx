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
import { moveFocus } from '../gridNav.js';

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
    else if (event.key === 'ArrowDown') { event.preventDefault(); document.querySelector('[data-nav]')?.focus({ preventScroll: true }); }
  };
  return (
    <div className="shrink-0 px-3 py-2.5">
      <div className="flex h-9 items-center gap-2 rounded-full border border-border/70 bg-card px-3 shadow-xs focus-within:ring-2 focus-within:ring-ring">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          data-apps-search=""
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

/** Arrow keys move between apps (also across sections; Up from the top goes back to the search box); Shift+Enter opens it on the phone. */
function appKeys(event, app, actions) {
  if (isImeKey(event)) return;
  if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); actions.open(app, 'phone'); return; }
  if (moveFocus(event, { onTop: () => document.querySelector('[data-apps-search]')?.focus() })) event.preventDefault();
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
      data-nav=""
      onKeyDown={(e) => appKeys(e, app, actions)}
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
      data-nav=""
      onKeyDown={(e) => appKeys(e, app, actions)}
      className={cn('flex w-full min-w-0 cursor-pointer flex-col items-center gap-1 rounded-xl py-1.5 outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring', !travels && '[content-visibility:auto] [contain-intrinsic-size:auto_72px]')}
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
    <div data-nav-root="" className="dex-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-2">
      <div data-nav-grid="" data-nav-columns="1">
      {results.map((app) => <Row key={appId(app)} data-result app={app} query={query} actions={actions} />)}
      </div>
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

const Grid = ({ children }) => <div data-nav-grid="" data-nav-columns={COLUMNS} className="grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }}>{children}</div>;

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
  const [active, setActive] = useState(null);       // the letter last jumped to (the rail keeps it lit)
  // Jumping scrolls the letter's first app to the top and lights its apps up for a moment, so the eye finds where it landed. From the
  // keyboard the focus goes in with it: the arrow keys continue from there.
  const jump = (key, fromKeyboard = false) => {
    const root = scroller.current;
    if (!root) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    root.querySelector(`[data-letter="${key}"]`)?.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    setActive(key);
    const members = [...root.querySelectorAll(`[data-group="${key}"]`)];
    for (const el of members) {
      el.classList.remove('apps-landed');
      void el.offsetWidth;                            // restarts the animation when the same letter is pressed twice
      el.classList.add('apps-landed');
      el.addEventListener('animationend', () => el.classList.remove('apps-landed'), { once: true });
    }
    if (fromKeyboard) (members[0]?.matches('[data-nav]') ? members[0] : members[0]?.querySelector('[data-nav]'))?.focus({ preventScroll: true });
  };
  const railKeys = (event) => {
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus();
  };
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} data-nav-root="" className="no-scrollbar h-full overflow-y-auto pb-2 pl-3 pr-8">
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
          {view === 'list' ? (
            <div data-nav-grid="" data-nav-columns="1">
              {groups.map((group) => (
                <div key={group.key} data-letter={group.key} data-group={group.key} className="rounded-xl">
                  {group.apps.map((app) => <Row key={appId(app)} app={app} actions={actions} travels={travels} />)}
                </div>
              ))}
            </div>
          ) : (
            <Grid>
              {groups.flatMap((group) => group.apps.map((app, i) => (
                <Tile key={appId(app)} data-letter={i === 0 ? group.key : undefined} data-group={group.key} app={app} actions={actions} travels={travels} />
              )))}
            </Grid>
          )}
        </Section>
      </div>
      {/* The rail has a column of its own (the list leaves it room on the right) and a soft capsule behind it, so it reads as a control and
          not as letters stuck to the card edges. */}
      <nav aria-label={t('flyout.harf_rayi')} onKeyDown={railKeys} className="absolute inset-y-1 right-1 flex w-5 flex-col items-center justify-center rounded-full bg-muted/70 py-1">
        {groups.map((group) => (
          <button
            key={group.key}
            type="button"
            aria-current={active === group.key ? 'true' : undefined}
            onClick={(event) => jump(group.key, event.detail === 0)}
            className={cn(
              'grid min-h-0 w-4 flex-1 cursor-pointer place-items-center rounded-full text-[10px] font-semibold leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
              active === group.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
            style={{ maxHeight: 18 }}
          >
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
