// Masaüstü → sağ tık → "Simgeleri yönet". Telefondaki uygulamalardan hangilerinin masaüstünde duracağını seçtirir.
//
//   - Her satır TEK anahtar (role="switch"): tıklayınca masaüstüne eklenir / kaldırılır; sonuç anında masaüstünde görünür.
//   - Arama (ad + paket), süzgeç (Tümü / Masaüstünde / Eklenmemiş), A–Z harf grupları, OpenDeX uygulamaları üstte.
//   - Doluluk çubuğu: 119 hücrenin kaçı dolu. Dolu masaüstüne ekleme reddedilir ve nedeni söylenir.
//   - Her değişiklik "Geri al" ile döner (toplu işlemler ve "Önerilen düzen" dahil) — onay penceresi gerekmez.
//   - Klavye: arama ↔ liste ok tuşlarıyla, Boşluk/Enter anahtarı çevirir, listedeyken yazmak aramaya geçer, Esc önce aramayı
//     temizler sonra kapatır.
// Mantık manageIcons.js'te (saf, testli); bu dosya yalnız çizim ve etkileşimdir.
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCheck, Folder, Minus, PackageOpen, Plus, RotateCcw, Search, SearchX, SlidersHorizontal, Undo2, X } from 'lucide-react';
import AppIcon from '../ui/AppIcon.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { Segmented } from '../flyout/parts.jsx';
import { SwitchThumb } from '../ui/Switch.jsx';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { cn } from '../lib/utils.js';
import {
  appName,
  buildSections,
  countLabel,
  desktopStats,
  filterCounts,
  flatten,
  folderMembership,
  packagesOnDesktop,
  placeApps,
  removeApps,
  trLower,
  withCustomKept,
} from './manageIcons.js';
import { t } from '../i18n/index.js';

const STATUS_MS = 8000;
const PAGE_STEP = 8;

/** Aranan metni kalın gösterir. Küçük harfe çevirmek uzunluğu değiştirirse (nadir Unicode durumları) vurgusuz döner. */
function Highlight({ text, needle }) {
  if (!needle) return text;
  const lower = trLower(text);
  const at = lower.length === text.length ? lower.indexOf(needle) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-full bg-primary/15 px-0.5 font-bold text-foreground">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

const AppRow = memo(function AppRow({ app, on, folderNames, needle, onToggle }) {
  const name = appName(app);
  return (
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={name}
        data-manage-row=""
        title={[app.package, folderNames && t('desktop.klasorde_value', { value: folderNames.join(', ') })].filter(Boolean).join(' · ')}
        onClick={() => onToggle(app)}
        className="group flex w-full scroll-mt-8 cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-left transition-[background-color,transform] duration-150 [contain-intrinsic-size:auto_52px] [content-visibility:auto] hover:bg-accent/50 active:scale-[0.99] active:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AppIcon pkg={app.package} displayName={name} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold leading-4"><Highlight text={name} needle={needle} /></span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-[10px] leading-4 text-muted-foreground">{app.package}</span>
            {folderNames && (
              <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 text-[9.5px] leading-4 text-muted-foreground">
                <Folder className="size-2.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{folderNames.join(', ')}</span>
              </span>
            )}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2.5">
          <span className={cn(
            'text-[10.5px] font-semibold transition-opacity duration-150 max-[480px]:hidden',
            on ? 'text-foreground' : 'text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
          )}>
            {on ? t('desktop.masaustunde') : t('desktop.eklenmedi')}
          </span>
          <SwitchThumb checked={on} />
        </span>
      </button>
    </li>
  );
});

function EmptyState({ icon: Icon, title, hint, action }) {
  return (
    <div className="grid h-full min-h-48 place-items-center px-6 py-8 text-center">
      <div className="max-w-xs">
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-6" strokeWidth={1.6} aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-semibold">{title}</p>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}

function ManageIconsBody({ onClose, apps, layout, custom, cells, getDefaultLayout, onLayoutChange }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [status, setStatus] = useState(null); // { text, tone: 'info' | 'warn', undo?: düzen }
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const headingId = useId();

  // Olay işleyicileri her çizimde değişmesin diye güncel değerler ref'te: AppRow memo kalır, 300 satır boşuna çizilmez.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const queryRef = useRef(query);
  queryRef.current = query;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const onSet = useMemo(() => packagesOnDesktop(layout), [layout]);
  const stats = useMemo(() => desktopStats(apps, layout, cells), [apps, layout, cells]);
  const counts = useMemo(() => filterCounts(apps, onSet), [apps, onSet]);
  const folders = useMemo(() => folderMembership(custom), [custom]);
  const needle = trLower(query).trim();
  const sections = useMemo(() => buildSections(apps, { query, filter, onSet }), [apps, query, filter, onSet]);
  const visible = useMemo(() => flatten(sections), [sections]);
  const addable = useMemo(() => visible.filter((app) => !onSet.has(app.package)), [visible, onSet]);
  const removable = useMemo(() => visible.filter((app) => onSet.has(app.package)), [visible, onSet]);

  // Esc: önce arama temizlenir, ikinci Esc kapatır (Dialog'un kendi Esc'i kapalı — ikisi çakışmasın).
  useEffect(
    () =>
      pushEscapeHandler(() => {
        if (queryRef.current) {
          setQuery('');
          searchRef.current?.focus();
        } else {
          closeRef.current();
        }
      }),
    [],
  );

  // Açılışta arama odakta (dokunmatik cihazda ekran klavyesi açılmasın diye atlanır).
  useEffect(() => {
    if (window.matchMedia?.('(pointer: coarse)')?.matches) return undefined;
    const frame = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Durum satırı kendiliğinden kapanır; "Geri al" fırsatı bu sürede.
  useEffect(() => {
    if (!status) return undefined;
    const timer = setTimeout(() => setStatus(null), STATUS_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const commit = useCallback(
    (next, text, tone = 'info') => {
      setStatus({ text, tone, undo: layoutRef.current });
      onLayoutChange(next);
    },
    [onLayoutChange],
  );

  const toggle = useCallback(
    (app) => {
      const current = layoutRef.current;
      const name = appName(app);
      if (packagesOnDesktop(current).has(app.package)) {
        commit(removeApps(current, [app.package]).layout, t('desktop.name_masaustunden_kaldirildi', { name }));
        return;
      }
      const { layout: next, placed } = placeApps(current, [app.package], cells);
      if (!placed) {
        setStatus({ text: t('desktop.masaustu_dolu_once_bir_simgeyi'), tone: 'warn' });
        return;
      }
      commit(next, t('desktop.name_masaustune_eklendi', { name }));
    },
    [cells, commit],
  );

  const addAll = () => {
    const { layout: next, placed, skipped } = placeApps(layoutRef.current, addable.map((app) => app.package), cells);
    if (!placed) {
      setStatus({ text: t('desktop.masaustu_dolu_once_bir_simgeyi'), tone: 'warn' });
      return;
    }
    commit(
      next,
      skipped ? t('desktop.countlabel_eklendi_countlabel2_icin', { countLabel: countLabel(placed), countLabel2: countLabel(skipped) }) : t('desktop.countlabel_masaustune_eklendi', { countLabel: countLabel(placed) }),
      skipped ? 'warn' : 'info',
    );
  };

  const removeAll = () => {
    const { layout: next, removed } = removeApps(layoutRef.current, removable.map((app) => app.package));
    if (removed) commit(next, t('desktop.countlabel_masaustunden_kaldirildi', { countLabel: countLabel(removed) }));
  };

  const resetDefaults = () => {
    commit(withCustomKept(getDefaultLayout(), layoutRef.current, cells), t('desktop.onerilen_duzen_uygulandi'));
  };

  const undo = () => {
    if (!status?.undo) return;
    onLayoutChange(status.undo);
    setStatus({ text: t('desktop.degisiklik_geri_alindi'), tone: 'info' });
  };

  const rows = () => [...(listRef.current?.querySelectorAll('[data-manage-row]') ?? [])];

  const onListKeyDown = (event) => {
    const { key } = event;
    if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      searchRef.current?.focus(); // yazmaya başlamak aramaya geçirir; karakter yeni odağa yazılır
      return;
    }
    const all = rows();
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    let to = null;
    if (key === 'ArrowDown') to = Math.min(all.length - 1, at + 1);
    else if (key === 'ArrowUp') to = at - 1;
    else if (key === 'PageDown') to = Math.min(all.length - 1, at + PAGE_STEP);
    else if (key === 'PageUp') to = Math.max(0, at - PAGE_STEP);
    else if (key === 'Home') to = 0;
    else if (key === 'End') to = all.length - 1;
    else return;
    event.preventDefault();
    if (to < 0) searchRef.current?.focus();
    else all[to]?.focus();
  };

  const filtered = Boolean(query.trim()) || filter !== 'all';
  const fullness = cells > 0 ? Math.min(100, (stats.used / cells) * 100) : 0;
  const nearlyFull = stats.used / cells >= 0.9;

  let empty = null;
  if (apps.length === 0) {
    empty = <EmptyState icon={PackageOpen} title={t('desktop.uygulama_listesi_bos')} hint={t('desktop.telefon_bagliyken_uygulamalar_burada')} />;
  } else if (visible.length === 0 && query.trim()) {
    empty = (
      <EmptyState
        icon={SearchX}
        title={t('desktop.trim_ile_eslesen_uygulama_yok', { trim: query.trim() })}
        hint={t('desktop.ad_veya_paket_adinin_bir_bolumunu')}
        action={<Button size="sm" variant="outline" onClick={() => { setQuery(''); searchRef.current?.focus(); }}>{t('common.aramayi_temizle')}</Button>}
      />
    );
  } else if (visible.length === 0 && filter === 'off') {
    empty = (
      <EmptyState
        icon={CheckCheck}
        title={t('desktop.tum_uygulamalar_masaustunde')}
        hint={t('desktop.kaldirdiginiz_uygulamalar_burada')}
        action={<Button size="sm" variant="outline" onClick={() => setFilter('all')}>{t('desktop.tumunu_goster')}</Button>}
      />
    );
  } else if (visible.length === 0) {
    empty = (
      <EmptyState
        icon={PackageOpen}
        title={t('desktop.masaustunde_uygulama_yok')}
        hint={t('desktop.eklemek_icin_eklenmemis_sekmesine')}
        action={<Button size="sm" variant="outline" onClick={() => setFilter('off')}>{t('desktop.eklenmemisleri_goster')}</Button>}
      />
    );
  }

  return (
    <>
      <header className="flex items-start gap-3 px-5 pb-3 pt-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
          <SlidersHorizontal className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-[15px] font-semibold leading-5 tracking-[-0.015em]">{t('desktop.simgeleri_yonet')}</h2>
          <p className="text-[11px] leading-4 text-muted-foreground [@media(max-height:560px)]:hidden">
            {t('desktop.hangi_uygulamalarin_masaustunde')}
          </p>
        </div>
        <IconButton label={t('common.kapat')} size="sm" shape="full" danger="close" onClick={onClose}><X /></IconButton>
      </header>

      <div className="mx-4 rounded-2xl border border-border/70 bg-card px-3.5 py-2.5 shadow-xs">
        <div className="flex items-baseline justify-between gap-3 text-[11.5px]">
          <span><b className="font-semibold tabular-nums">{stats.onDesktop}</b> {' '}{t('desktop.uygulama_masaustunde')}</span>
          <span className={cn('tabular-nums', nearlyFull ? 'text-warning' : 'text-muted-foreground')}>
            {t('desktop.used_cells_yer_dolu', { used: stats.used, cells })}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t('desktop.masaustu_dolulugu')}
          aria-valuemin={0}
          aria-valuemax={cells}
          aria-valuenow={stats.used}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className={cn('h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]', nearlyFull ? 'bg-warning' : 'bg-primary')} style={{ width: `${fullness}%` }} />
        </div>
      </div>

      {/* Search on its own line, the filter under it at full width: its counts are never cut. */}
      <div className="flex flex-col gap-2 px-4 pb-2 pt-3">
        <div className="relative" role="search">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t('desktop.uygulama_ara')}
            aria-label={t('desktop.uygulama_ara')}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                rows()[0]?.focus();
              }
            }}
            className="h-9 w-full rounded-full bg-muted pl-9 pr-9 text-[12px] text-foreground outline-none transition-shadow duration-150 placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <span className="absolute right-1.5 top-1/2 -translate-y-1/2">
              <IconButton label={t('common.aramayi_temizle')} size="xs" shape="full" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><X /></IconButton>
            </span>
          )}
        </div>
        <Segmented
          label={t('desktop.gosterilecek_uygulamalar')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('desktop.tumu_all', { all: counts.all }) },
            { value: 'on', label: t('desktop.masaustunde_on', { on: counts.on }) },
            { value: 'off', label: t('desktop.eklenmemis_off', { off: counts.off }) },
          ]}
        />
      </div>

      <div className="flex items-center justify-between gap-2 px-5 pb-1.5">
        <span className="text-[11px] text-muted-foreground">
          {countLabel(visible.length, filtered ? t('desktop.sonuc') : 'uygulama')}
        </span>
        <span className="flex items-center gap-0.5">
          <Button size="2xs" variant="ghost" disabled={addable.length === 0} onClick={addAll} startIcon={<Plus className="size-3" />} className="rounded-full px-2.5">
            {filtered ? t('desktop.gorunenleri_ekle') : t('desktop.tumunu_ekle')} ({addable.length})
          </Button>
          <Button size="2xs" variant="ghost" disabled={removable.length === 0} onClick={removeAll} startIcon={<Minus className="size-3" />} className="rounded-full px-2.5">
            {filtered ? t('desktop.gorunenleri_kaldir') : t('desktop.tumunu_kaldir')} ({removable.length})
          </Button>
        </span>
      </div>

      <div ref={listRef} onKeyDown={onListKeyDown} className="dex-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        {empty ??
          sections.map((section) => (
            <section key={section.key} aria-label={section.label}>
              <h3 className="sticky top-0 z-10 bg-popover/95 px-5 py-1 text-[10.5px] font-semibold tracking-wide text-muted-foreground backdrop-blur">
                {section.label}
              </h3>
              <ul className="px-2">
                {section.apps.map((app) => (
                  <AppRow key={app.package} app={app} on={onSet.has(app.package)} folderNames={folders.get(app.package)} needle={needle} onToggle={toggle} />
                ))}
              </ul>
            </section>
          ))}
      </div>

      <footer className="px-4 pb-4 pt-2">
        {/* What just happened, as an ink pill with its undo (the notification centre's snack); a full desktop speaks in warning colour. */}
        <div className="flex min-h-8 items-center justify-center" role="status" aria-live="polite">
          {status && (
            <motion.span
              key={status.text}
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className={cn(
                'flex h-8 max-w-full items-center gap-1 rounded-full pl-3.5 text-[11.5px] font-semibold',
                status.undo ? 'pr-1' : 'pr-3.5',
                status.tone === 'warn' ? 'bg-warning/15 text-foreground ring-1 ring-warning/30' : 'bg-primary text-primary-foreground',
              )}
            >
              <span className="min-w-0 truncate">{status.text}</span>
              {status.undo && (
                <button
                  type="button"
                  onClick={undo}
                  className="flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-primary-foreground/15 px-2.5 text-[11px] font-semibold outline-none transition-colors hover:bg-primary-foreground/25 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Undo2 className="size-3" />
                  {t('desktop.geri_al')}
                </button>
              )}
            </motion.span>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={resetDefaults} startIcon={<RotateCcw className="size-3.5 transition-transform duration-300 group-hover/reset:-rotate-[200deg]" />} className="group/reset rounded-full">{t('desktop.onerilen_duzen')}</Button>
          <Button size="sm" onClick={onClose} className="rounded-full px-5 active:scale-[0.97]">{t('desktop.bitti')}</Button>
        </div>
      </footer>
    </>
  );
}

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {() => void} props.onClose
 * @param {{ package: string, display_name?: string, isBuiltin?: boolean }[]} props.apps
 * @param {Record<number, string>} props.layout     hücre → paket | 'custom-…'
 * @param {{ id: string, name: string, appIds?: string[] }[]} props.custom  masaüstü klasörleri
 * @param {number} props.cells                       masaüstü hücre sayısı (119)
 * @param {() => Record<number, string>} props.getDefaultLayout  "Önerilen düzen" için varsayılan yerleşim
 * @param {(next: Record<number, string>) => void} props.onLayoutChange  yeni düzeni kaydeder (Desktop.persistLayout)
 */
export default function ManageIconsDialog({ open, onClose, ...body }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      closeOnEscape={false}
      label={t('desktop.simgeleri_yonet')}
      className="flex h-[min(86vh,680px)] max-w-xl flex-col overflow-hidden rounded-[24px]"
    >
      {/* Gövde yalnız açıkken kurulur: arama/süzgeç/durum her açılışta temiz başlar; çıkış animasyonunda eski gövde kalır. */}
      {open && <ManageIconsBody onClose={onClose} {...body} />}
    </Dialog>
  );
}
