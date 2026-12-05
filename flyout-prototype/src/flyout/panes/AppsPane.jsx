// Uygulamalar sekmesi — "bir şey aç". Üstte yapışkan arama; altında Açık · Önerilen · Sabitlenmiş · Tüm uygulamalar.
// Tasarım kaynakları (araştırma 2026-12-05): Windows 11 Başlat (Kategori / Izgara / Liste, seçim hatırlanır; "en az 3 uygulama
// yoksa Diğer"; grupta en çok kullanılan başta), Pixel Launcher (öneri satırı; öneri gizlenebilir), Raycast (frecency arama,
// baş harf), iOS Uygulama Arşivi (harf başlıkları yerine kenarda A–Z rayı).
// Yazınca yalnız sonuçlar kalır: ↵ pencerede aç, Shift+↵ telefonda aç, ↑/↓ gez, Esc temizle.
import { AnimatePresence, motion } from 'framer-motion';
import {
  AppWindow,
  CircleAlert,
  CircleCheck,
  Copy,
  EyeOff,
  FileUp,
  Info,
  LayoutGrid,
  List,
  Package,
  Pin,
  PinOff,
  Search,
  Shapes,
  Smartphone,
  SquareArrowOutUpRight,
  Tag,
  X,
} from 'lucide-react';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';
import { appByPkg } from '../../mock/apps.js';
import { useFlyoutContext } from '../FlyoutContext.js';
import { PcReturnIcon } from '../icons.jsx';
import { CATEGORIES, categorize, frecency, letterOf, suggestions } from '../apps/appsModel.js';
import { frequentApps, searchApps } from '../model.js';
import { useFly } from '../store.js';
import { AppGlyph } from '../ui/AppGlyph.jsx';
import { SectionLabel } from '../ui/controls.jsx';
import { LetterRail } from '../ui/LetterRail.jsx';
import { railAnchor, ScrollRail } from '../ui/ScrollRail.jsx';

export function AppsPane() {
  const search = useFly((s) => s.search);
  const apps = useFly((s) => s.apps);
  const dropResult = useFly((s) => s.dropResult);
  const query = search.trim();
  const usage = useFly((s) => s.usage);
  // Arama sırası alışkanlıktan öğrenir (frecency): eşit eşleşmede daha sık/yakın kullanılan önce.
  const results = useMemo(() => {
    const now = Date.now();
    return searchApps(apps, query, { score: (a) => frecency(usage[a.pkg], now) });
  }, [apps, query, usage]);
  const [active, setActive] = useState(0);

  useEffect(() => setActive(0), [query]);

  return (
    <div className="flex min-h-full flex-col">
      {/* Arama: 60 px (12 · 36 · 12), yapışkan; dururken zeminsiz, içerik altından geçince zemin + çizgi. */}
      <div data-sticky-head className="fly-sticky sticky top-0 z-20 px-4 pb-3 pt-3">
        <SearchField results={results} active={active} setActive={setActive} />
      </div>
      <div className="px-4 pb-4">
        <AnimatePresence initial={false}>{dropResult && <DropResultCard key="drop" result={dropResult} />}</AnimatePresence>
        {query ? (
          <SearchResults query={query} results={results} active={active} setActive={setActive} />
        ) : (
          <>
            <OpenSection />
            <SuggestedSection />
            <PinnedSection />
            <AllApps apps={apps} />
          </>
        )}
      </div>
    </div>
  );
}

// ── Arama ────────────────────────────────────────────────────────────────────────────────────────────────────
function SearchField({ results, active, setActive }) {
  const { searchRef } = useFlyoutContext();
  const search = useFly((s) => s.search);
  const api = useFly.getState();
  const query = search.trim();

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (event.key === 'Enter' && results[active]) {
      event.preventDefault();
      api.openApp(results[active].app.pkg, event.shiftKey ? 'phone' : 'pc');
      if (event.shiftKey) api.setSearch('');
    } else if (event.key === 'Escape' && search) {
      event.preventDefault();
      event.stopPropagation();
      api.setSearch('');
    }
  };

  return (
    <label className="flex h-9 items-center gap-2 rounded-[8px] border border-border/80 bg-flyout-card px-2.5 transition-shadow focus-within:border-ring/70 focus-within:ring-2 focus-within:ring-ring/20">
      <Search className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={2} />
      <input
        ref={searchRef}
        value={search}
        onChange={(e) => api.setSearch(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Uygulama ara…"
        role="combobox"
        aria-label="Uygulama ara"
        aria-expanded={Boolean(query)}
        aria-controls="fly-search-results"
        aria-autocomplete="list"
        aria-activedescendant={query && results[active] ? `fly-res-${results[active].app.pkg}` : undefined}
        spellCheck={false}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-[12.5px] font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground/85"
      />
      {search && (
        <button
          type="button"
          aria-label="Aramayı temizle"
          onClick={() => {
            api.setSearch('');
            searchRef.current?.focus();
          }}
          className="fly-focus -mr-1 flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={2.2} />
        </button>
      )}
    </label>
  );
}

function SearchResults({ query, results, active, setActive }) {
  const api = useFly.getState();
  const windows = useFly((s) => s.windows);
  const { openContextMenu } = useFlyoutContext();
  const activeRef = useRef(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!results.length) {
    return (
      <div className="flex flex-col items-center px-6 pt-10 text-center">
        <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-flyout-card text-muted-foreground">
          <Search className="size-5" strokeWidth={1.7} />
        </div>
        <p className="text-[12.5px] font-semibold">“{query}” telefonunda bulunamadı</p>
        <p className="mt-1 text-[11px] text-muted-foreground">Yazımı kontrol et ya da mağazada ara.</p>
        <button
          type="button"
          onClick={() => {
            api.setSearch('');
            api.openApp('com.android.vending', 'pc');
          }}
          className="fly-focus mt-3 inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11.5px] font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          Play Store'da ara
          <SquareArrowOutUpRight className="size-3.5" strokeWidth={2} />
        </button>
      </div>
    );
  }

  return (
    <>
      <div id="fly-search-results" role="listbox" aria-label="Arama sonuçları" className="space-y-px">
        {results.map(({ app, ranges }, i) => {
          const selected = i === active;
          const open = windows.find((w) => w.pkg === app.pkg);
          return (
            <div
              key={app.pkg}
              ref={selected ? activeRef : undefined}
              id={`fly-res-${app.pkg}`}
              role="option"
              aria-selected={selected}
              aria-label={`${app.name}${stateText(open)}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => api.openApp(app.pkg, 'pc')}
              onContextMenu={(e) => openAppMenu(e, app.pkg, openContextMenu)}
              className={cn(
                'flex h-9 cursor-default items-center gap-2.5 rounded-[7px] pl-2.5 pr-2 transition-colors duration-100',
                selected ? 'bg-accent/65' : 'hover:bg-accent/35',
              )}
            >
              <AppGlyph pkg={app.pkg} size={24} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                <Highlight text={app.name} ranges={ranges} />
              </span>
              {open && <span className="shrink-0 text-[10.5px] font-medium text-muted-foreground">{open.location === 'pc' ? 'Açık' : 'Telefonda'}</span>}
              {selected && (
                <kbd className="flex h-5 shrink-0 items-center rounded-[4px] border border-border bg-flyout px-1.5 font-sans text-[10.5px] font-semibold text-muted-foreground">
                  ↵
                </kbd>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[10.5px] text-muted-foreground">
        <span>
          <Kbd>↵</Kbd> pencerede aç
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <Kbd>Shift</Kbd>+<Kbd>↵</Kbd> telefonda aç
        </span>
      </p>
    </>
  );
}

function Kbd({ children }) {
  return <kbd className="mx-0.5 rounded-[3px] border border-border bg-flyout-card px-1 py-px font-sans text-[10px] font-semibold">{children}</kbd>;
}

/** Eşleşen aralıkları kalın yazar (baş harf aramasında birden çok aralık: "[H]esap [M]akinesi"). */
function Highlight({ text, ranges }) {
  const parts = [];
  let at = 0;
  ranges.forEach(([start, len], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <strong key={i} className="font-extrabold">
        {text.slice(start, start + len)}
      </strong>,
    );
    at = start + len;
  });
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/** Ekran okuyucu için satırın durumu (görsel "Açık / Telefonda" etiketinin karşılığı). */
const stateText = (open) => (open ? (open.location === 'pc' ? ', pencerede açık' : ', telefonda açık') : '');

// ── Menüler ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Uygulama sağ tık menüsü; "Kategori" kendi alt menüsünü aynı yerde açar (macOS'a gelen "kategori değiştirilemiyor" şikâyeti). */
function openAppMenu(event, pkg, openContextMenu, { suggested } = {}) {
  const { clientX, clientY, currentTarget } = event;
  const reopen = (items, label) => openContextMenu({ preventDefault() {}, stopPropagation() {}, clientX, clientY, currentTarget }, items, label);
  openContextMenu(event, appMenuItems(pkg, { suggested, onCategory: () => reopen(categoryMenuItems(pkg), 'Kategori') }), appByPkg(pkg).name);
}

function categoryMenuItems(pkg) {
  const s = useFly.getState();
  const app = appByPkg(pkg);
  const own = s.categoryOverrides[pkg];
  const current = own ?? app.category ?? 'other';
  return [
    { heading: `${app.name} · kategori` },
    ...Object.entries(CATEGORIES).map(([id, label]) => ({
      id,
      label,
      checked: current === id,
      onSelect: () => s.setCategory(pkg, id === app.category ? null : id),
    })),
    ...(own
      ? [
          { separator: true },
          { id: 'reset', label: "Android'in seçimine dön", sub: CATEGORIES[app.category ?? 'other'], onSelect: () => s.setCategory(pkg, null) },
        ]
      : []),
  ];
}

function appMenuItems(pkg, { suggested, onCategory } = {}) {
  const s = useFly.getState();
  const pinned = s.pinned.includes(pkg);
  const onTaskbar = s.taskbarPins.includes(pkg);
  const category = s.categoryOverrides[pkg] ?? appByPkg(pkg).category ?? 'other';
  return [
    { id: 'open-pc', label: 'Pencerede aç', icon: AppWindow, onSelect: () => s.openApp(pkg, 'pc') },
    { id: 'open-phone', label: 'Telefonda aç', icon: Smartphone, onSelect: () => s.openApp(pkg, 'phone') },
    { separator: true },
    ...(suggested ? [{ id: 'hide', label: 'Önerilerde gösterme', icon: EyeOff, onSelect: () => s.hideSuggestion(pkg) }] : []),
    { id: 'pin', label: pinned ? 'Sabitlemeyi kaldır' : 'Panele sabitle', icon: pinned ? PinOff : Pin, onSelect: () => s.togglePin(pkg) },
    { id: 'taskbar', label: onTaskbar ? 'Görev çubuğundan kaldır' : 'Görev çubuğuna sabitle', icon: Pin, onSelect: () => s.toggleTaskbarPin(pkg) },
    { id: 'start', label: "Başlat'a ekle", icon: SquareArrowOutUpRight, onSelect: () => s.showToast(`${appByPkg(pkg).name} Başlat menüsüne eklendi`) },
    ...(onCategory ? [{ separator: true }, { id: 'category', label: 'Kategoriyi değiştir…', sub: CATEGORIES[category], icon: Tag, onSelect: onCategory }] : []),
  ];
}

function openMenuItems(win) {
  const s = useFly.getState();
  const onPc = win.location === 'pc';
  return [
    onPc
      ? { id: 'front', label: 'Öne getir', icon: AppWindow, onSelect: () => s.openApp(win.pkg, 'pc') }
      : { id: 'back', label: "PC'ye geri al", icon: PcReturnIcon, onSelect: () => s.moveWindow(win.id, 'pc') },
    ...(onPc ? [{ id: 'to-phone', label: 'Telefona aktar', icon: Smartphone, onSelect: () => s.moveWindow(win.id, 'phone') }] : []),
    {
      id: 'manage',
      label: 'Pencere sekmesinde yönet',
      icon: AppWindow,
      onSelect: () => {
        s.setTarget(win.id);
        s.setTab('window');
      },
    },
    { separator: true },
    { id: 'close', label: 'Uygulamayı kapat', icon: X, tone: 'danger', onSelect: () => s.removeApp(win.id) },
  ];
}

// ── Açık ─────────────────────────────────────────────────────────────────────────────────────────────────────
function OpenSection() {
  const windows = useFly((s) => s.windows);
  const moving = useFly((s) => s.moving);
  const { openContextMenu } = useFlyoutContext();
  const api = useFly.getState();
  if (!windows.length) return null;
  return (
    <section aria-labelledby="fly-open" className="mb-4">
      <SectionLabel id="fly-open">Açık · {windows.length}</SectionLabel>
      <div className="grid grid-cols-5 gap-y-1">
        {windows.map((win) => {
          const app = appByPkg(win.pkg);
          const badge = win.location === 'phone' ? 'phone' : win.playing ? 'playing' : undefined;
          const state = moving[win.id] ? 'aktarılıyor' : win.location === 'phone' ? 'telefonda bekliyor' : win.playing ? 'ses çalıyor' : 'pencerede açık';
          return (
            <AppTile
              key={win.id}
              pkg={win.pkg}
              label={app?.name ?? 'Telefon ekranı'}
              badge={badge}
              ariaLabel={`${app?.name ?? 'Telefon ekranı'}, ${state}`}
              busy={Boolean(moving[win.id])}
              onClick={() => api.openApp(win.pkg, 'pc')}
              onContextMenu={(e) => openContextMenu(e, openMenuItems(win), app?.name)}
            />
          );
        })}
      </div>
    </section>
  );
}

// ── Önerilen (Pixel Launcher öneri satırı) ────────────────────────────────────────────────────────────────────────
// Son ve sık kullanımdan (frecency) 5 uygulama. Açık olanlar ve sabitlenenler TEKRAR ETMEZ; sağ tık → "Önerilerde gösterme".
function SuggestedSection() {
  const apps = useFly((s) => s.apps);
  const usage = useFly((s) => s.usage);
  const windows = useFly((s) => s.windows);
  const pinned = useFly((s) => s.pinned);
  const hidden = useFly((s) => s.hiddenSuggestions);
  const { openContextMenu } = useFlyoutContext();
  const api = useFly.getState();
  const list = useMemo(
    () => suggestions(apps, usage, { exclude: [...windows.map((w) => w.pkg), ...pinned], hidden, now: Date.now(), n: 5 }),
    [apps, usage, windows, pinned, hidden],
  );
  if (!list.length) return null;
  return (
    <section aria-labelledby="fly-suggest" className="mb-4">
      <SectionLabel id="fly-suggest" right={<span className="text-[10px] text-muted-foreground/80">son ve sık kullandıkların</span>}>
        Önerilen
      </SectionLabel>
      <div className="grid grid-cols-5 gap-y-1">
        {list.map((app) => (
          <AppTile
            key={app.pkg}
            pkg={app.pkg}
            label={app.name}
            ariaLabel={`${app.name}, önerilen`}
            onClick={() => api.openApp(app.pkg, 'pc')}
            onContextMenu={(e) => openAppMenu(e, app.pkg, openContextMenu, { suggested: true })}
          />
        ))}
      </div>
    </section>
  );
}

// ── Sabitlenmiş ──────────────────────────────────────────────────────────────────────────────────────────────
function PinnedSection() {
  const pinned = useFly((s) => s.pinned);
  const apps = useFly((s) => s.apps);
  const { openContextMenu } = useFlyoutContext();
  const api = useFly.getState();
  const [drag, setDrag] = useState(null); // { from, over }
  const tiles = useRef([]);

  const frequent = !pinned.length;
  const list = frequent ? frequentApps(apps).map((a) => a.pkg) : pinned;

  const onKeyDown = (event, index) => {
    if (frequent || !event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const to = Math.max(0, Math.min(pinned.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)));
    api.movePinned(index, to);
    requestAnimationFrame(() => tiles.current[to]?.focus());
  };

  return (
    <section aria-labelledby="fly-pinned" className="mb-4">
      <SectionLabel id="fly-pinned">{frequent ? 'Sık kullanılan' : 'Sabitlenmiş'}</SectionLabel>
      <motion.div layout className="grid grid-cols-5 gap-y-1" title={frequent ? undefined : 'Sürükleyerek ya da Alt+← → ile sırala'}>
        {list.map((pkg, i) => (
          <motion.div layout="position" key={pkg} transition={{ type: 'spring', stiffness: 600, damping: 45 }}>
            <AppTile
              ref={(el) => (tiles.current[i] = el)}
              pkg={pkg}
              label={appByPkg(pkg).name}
              ariaLabel={`${appByPkg(pkg).name}${frequent ? '' : ', sabitlenmiş'}`}
              draggable={!frequent}
              dragging={drag?.from === i}
              dropTarget={drag && drag.over === i && drag.from !== i}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/x-opendex-pin', String(i));
                setDrag({ from: i, over: i });
              }}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                if (drag.over !== i) setDrag({ ...drag, over: i });
              }}
              onDrop={(e) => {
                if (!drag) return;
                e.preventDefault();
                api.movePinned(drag.from, i);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
              onKeyDown={(e) => onKeyDown(e, i)}
              onClick={() => api.openApp(pkg, 'pc')}
              onContextMenu={(e) => openAppMenu(e, pkg, openContextMenu)}
            />
          </motion.div>
        ))}
      </motion.div>
    </section>
  );
}

const AppTile = forwardRef(function AppTile({ pkg, label, badge, ariaLabel, busy, dragging, dropTarget, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel}
      title={label}
      className={cn(
        // 72 px: 8 · ikon 36 · 6 · ad 14 · 8
        'fly-focus group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-[8px] px-1 py-2 transition-colors duration-100 hover:bg-accent/45 active:bg-accent/70',
        dragging && 'opacity-35',
        dropTarget && 'bg-accent/70',
      )}
      {...rest}
    >
      <span className={cn('relative transition-transform duration-150 group-active:scale-95', busy && 'animate-pulse')}>
        <AppGlyph pkg={pkg} size={36} badge={badge} />
      </span>
      <span className="block h-[14px] w-full truncate text-center text-[11px] font-medium leading-[14px] text-foreground/90">{label}</span>
    </button>
  );
});

// ── Tüm uygulamalar: Kategori / Izgara / Liste (Windows 11; seçim hatırlanır) ───────────────────────────────────────
//   Kategori  Android kategorileri, "en az 3 yoksa Diğer", grupta en çok kullanılan başta; kenarda kategori rayı
//   Izgara    A–Z, büyük simge; kenarda harf rayı          Liste  A–Z satırlar, harf başlığı YOK; kenarda harf rayı
const VIEWS = [
  { value: 'category', label: 'Kategori', icon: Shapes },
  { value: 'grid', label: 'Izgara', icon: LayoutGrid },
  { value: 'list', label: 'Liste', icon: List },
];

function AllApps({ apps }) {
  const view = useFly((s) => s.appsView);
  const usage = useFly((s) => s.usage);
  const overrides = useFly((s) => s.categoryOverrides);
  const windows = useFly((s) => s.windows);
  const { openContextMenu } = useFlyoutContext();
  const api = useFly.getState();
  const contentRef = useRef(null);
  const sorted = useMemo(() => apps.filter((a) => !a.hidden).sort((a, b) => a.name.localeCompare(b.name, 'tr')), [apps]);
  const groups = useMemo(() => (view === 'category' ? categorize(apps, { overrides, usage, now: Date.now() }) : []), [view, apps, overrides, usage]);
  // Her harfin İLK öğesi harf rayının çapasıdır.
  const firstOfLetter = useMemo(() => {
    const seen = new Set();
    const map = {};
    for (const app of sorted) {
      const l = letterOf(app.name);
      if (!seen.has(l)) {
        seen.add(l);
        map[app.pkg] = l;
      }
    }
    return map;
  }, [sorted]);

  const tile = (app, extra) => {
    const open = windows.find((w) => w.pkg === app.pkg);
    return (
      <AppTile
        key={app.pkg}
        pkg={app.pkg}
        label={app.name}
        ariaLabel={`${app.name}${stateText(open)}`}
        badge={open ? (open.location === 'phone' ? 'phone' : undefined) : undefined}
        onClick={() => api.openApp(app.pkg, 'pc')}
        onContextMenu={(e) => openAppMenu(e, app.pkg, openContextMenu)}
        {...extra}
      />
    );
  };

  return (
    <section aria-labelledby="fly-all" ref={contentRef}>
      {view === 'category' ? (
        <ScrollRail key="cat-rail" contentRef={contentRef} label="Kategoriye git" />
      ) : (
        <LetterRail key="letter-rail" contentRef={contentRef} version={view} />
      )}
      <div className="mb-2 flex h-6 items-center justify-between">
        <h3 id="fly-all" className="section-label flex items-center gap-1.5">
          Tüm uygulamalar
          <span className="tabular-nums tracking-normal text-muted-foreground/80">{sorted.length}</span>
        </h3>
        <ViewSwitch value={view} onChange={api.setAppsView} />
      </div>

      {view === 'list' && (
        <div role="list" aria-label="Tüm uygulamalar, A'dan Z'ye">
          {sorted.map((app) => (
            <AppRow key={app.pkg} app={app} letterAnchor={firstOfLetter[app.pkg]} />
          ))}
        </div>
      )}

      {view === 'grid' && (
        <div className="grid grid-cols-5 gap-y-1" aria-label="Tüm uygulamalar, A'dan Z'ye">
          {sorted.map((app) => (
            <div key={app.pkg} data-letter-anchor={firstOfLetter[app.pkg]}>
              {tile(app)}
            </div>
          ))}
        </div>
      )}

      {view === 'category' &&
        groups.map((g) => (
          <div key={g.id} role="group" aria-label={g.label} className="mb-3 last:mb-0" {...railAnchor(g.label, 'Kategoriler', `${g.apps.length} uygulama`)}>
            <h4 className="mb-1 flex h-5 items-center gap-1.5 text-[11.5px] font-semibold">
              {g.label}
              <span className="text-[10.5px] font-medium tabular-nums text-muted-foreground">{g.apps.length}</span>
            </h4>
            <div className="grid grid-cols-5 gap-y-1">{g.apps.map((app) => tile(app))}</div>
          </div>
        ))}
    </section>
  );
}

/** Görünüm seçici: 3 simge, 24 px iz (20 px düğme + 2 × 2 px); iç köşe 4 = 6 − 2. */
function ViewSwitch({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Görünüm" className="flex rounded-[6px] bg-accent/45 p-[2px]">
      {VIEWS.map(({ value: v, label, icon: Icon }) => {
        const on = v === value;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => onChange(v)}
            className={cn(
              'fly-focus grid size-5 place-items-center rounded-[4px] transition-colors',
              on ? 'bg-flyout text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.1)]' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="size-3.5" strokeWidth={on ? 2.2 : 1.9} />
          </button>
        );
      })}
    </div>
  );
}

function AppRow({ app, letterAnchor }) {
  const isPinned = useFly((s) => s.pinned.includes(app.pkg));
  const open = useFly((s) => s.windows.find((w) => w.pkg === app.pkg));
  const { openContextMenu } = useFlyoutContext();
  const api = useFly.getState();
  return (
    <div
      role="listitem"
      data-letter-anchor={letterAnchor}
      className="group relative flex h-9 items-center rounded-[7px] transition-colors duration-100 focus-within:bg-accent/40 hover:bg-accent/40"
      onContextMenu={(e) => openAppMenu(e, app.pkg, openContextMenu)}
    >
      <button
        type="button"
        onClick={() => api.openApp(app.pkg, 'pc')}
        aria-label={`${app.name}${stateText(open)}: pencerede aç`}
        className="fly-focus-inset flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[7px] pl-2.5 pr-2 text-left"
      >
        <AppGlyph pkg={app.pkg} size={24} />
        <span className="min-w-0 truncate text-[12.5px] font-medium">{app.name}</span>
        {open && (
          <span className="ml-auto shrink-0 pr-1 text-[10.5px] font-medium text-muted-foreground transition-opacity group-focus-within:opacity-0 group-hover:opacity-0">
            {open.location === 'pc' ? 'Açık' : 'Telefonda'}
          </span>
        )}
      </button>
      <div className="absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-100 focus-within:opacity-100 group-hover:opacity-100">
        <RowAction label="Pencerede aç" onClick={() => api.openApp(app.pkg, 'pc')}>
          <AppWindow className="size-[15px]" strokeWidth={1.9} />
        </RowAction>
        <RowAction label="Telefonda aç" onClick={() => api.openApp(app.pkg, 'phone')}>
          <Smartphone className="size-[15px]" strokeWidth={1.9} />
        </RowAction>
        <RowAction label={isPinned ? 'Sabitlemeyi kaldır' : 'Panele sabitle'} onClick={() => api.togglePin(app.pkg)} active={isPinned}>
          {isPinned ? <PinOff className="size-[15px]" strokeWidth={1.9} /> : <Pin className="size-[15px]" strokeWidth={1.9} />}
        </RowAction>
      </div>
    </div>
  );
}

function RowAction({ label, children, active, onClick }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'fly-focus flex size-7 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-flyout hover:text-foreground hover:shadow-[0_0_0_1px_rgb(0_0_0/0.06)]',
        active && 'text-foreground',
      )}
    >
      {children}
    </button>
  );
}

// ── Dosya bırakma sonucu (APK kur / dosya gönder) ────────────────────────────────────────────────────────────
function DropResultCard({ result }) {
  const api = useFly.getState();
  const working = result.phase === 'working';
  let icon;
  let title;
  let body;
  let tone = 'neutral';
  if (working) {
    icon = result.isApk ? Package : FileUp;
    title = result.isApk ? 'Telefona kuruluyor…' : 'Telefona gönderiliyor…';
    body = result.name;
  } else if (result.kind === 'installed') {
    icon = CircleCheck;
    tone = 'success';
    title = 'Kuruldu';
    body = `${result.name} telefona kuruldu.`;
  } else if (result.kind === 'sent-apk') {
    icon = Info;
    tone = 'warning';
    title = 'Kurulum izni yok — dosya gönderildi';
    body = 'Kurulumu telefonda siz yapın:';
  } else if (result.kind === 'sent') {
    icon = CircleCheck;
    tone = 'success';
    title = 'Gönderildi';
    body = 'Telefondaki yeri:';
  } else {
    icon = CircleAlert;
    tone = 'danger';
    title = 'Yüklenemedi';
    body = 'Dosya telefona ulaşmadı. Bağlantıyı kontrol edip yeniden bırak.';
  }
  const Icon = icon;
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
      role="status"
      className="mb-4 flex gap-3 rounded-[8px] border border-border/70 bg-flyout-card p-3"
    >
      <span
        className={cn(
          'mt-px flex size-7 shrink-0 items-center justify-center rounded-full',
          tone === 'success' && 'bg-success/15 text-success',
          tone === 'warning' && 'bg-warning/20 text-warning-text',
          tone === 'danger' && 'bg-destructive/12 text-destructive',
          tone === 'neutral' && 'bg-accent/70 text-foreground',
        )}
      >
        <Icon className="size-4" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold leading-5">{title}</p>
        <p className="truncate text-[11px] leading-4 text-muted-foreground">{body}</p>
        {result.path && (
          <div className="mt-1.5 flex items-center gap-1 rounded-[5px] bg-flyout px-2 py-1">
            <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-foreground/85" title={result.path}>
              {result.path}
            </span>
            <button
              type="button"
              aria-label="Yolu kopyala"
              title="Yolu kopyala"
              onClick={() => {
                navigator.clipboard?.writeText(result.path).catch(() => {});
                api.showToast('Yol panoya kopyalandı');
              }}
              className="fly-focus flex size-6 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            >
              <Copy className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        )}
        {working && (
          <span className="relative mt-2 block h-[3px] overflow-hidden rounded-full bg-accent" aria-hidden="true">
            <motion.span
              className="absolute inset-y-0 w-2/5 rounded-full bg-primary"
              initial={{ x: '-100%' }}
              animate={{ x: '260%' }}
              transition={{ repeat: Infinity, duration: 1, ease: 'easeInOut' }}
            />
          </span>
        )}
      </div>
      {!working && (
        <button
          type="button"
          aria-label="Kapat"
          onClick={api.dismissDrop}
          className="fly-focus -mr-1 -mt-1 flex size-6 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={2.2} />
        </button>
      )}
    </motion.div>
  );
}
