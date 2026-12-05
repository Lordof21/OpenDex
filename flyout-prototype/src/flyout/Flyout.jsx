// Panelin kabuğu: tepsi ikonuna göre konum, açılış/kapanış hareketi, sekmeler, klavye (yaz-ara, Ctrl+1/2/3, Esc,
// odak tuzağı), dışarı tıklayınca kapanma, sağ tık menüsü, dosya bırakma katmanı ve panel içi bildirim.
// Boyut SABİT (F1): 376 × 560; ekran kısaysa yalnız gövde kısalır. Alt şerit yok: DeX geçişi başlıkta (FlyoutHeader).
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { AppWindow, CircleAlert, LayoutGrid, Smartphone, Upload } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn.js';
import { appByPkg, PHONE_SCREEN } from '../mock/apps.js';
import { FlyoutContext } from './FlyoutContext.js';
import { FlyoutHeader } from './FlyoutHeader.jsx';
import { phoneNeedsAttention, resolveTarget, TABS } from './model.js';
import { AppsPane } from './panes/AppsPane.jsx';
import { ConnectPane } from './panes/ConnectPane.jsx';
import { PhonePane } from './panes/PhonePane.jsx';
import { WindowPane } from './panes/WindowPane.jsx';
import { useFly } from './store.js';
import { AppGlyph } from './ui/AppGlyph.jsx';
import { Menu } from './ui/Menu.jsx';
import { ScrollArea } from './ui/ScrollArea.jsx';
import { UnderlineTabs } from './UnderlineTabs.jsx';

export const FLYOUT_WIDTH = 376;
export const FLYOUT_HEIGHT = 560;
const TASKBAR = 48;
const GAP = 12;

export function Flyout({ anchorRef }) {
  const open = useFly((s) => s.open);
  return <AnimatePresence>{open && <FlyoutPanel key="flyout" anchorRef={anchorRef} />}</AnimatePresence>;
}

function useAnchorGeometry(anchorRef) {
  const compute = useCallback(() => {
    const r = anchorRef.current?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const right = r ? Math.min(vw - GAP, Math.max(FLYOUT_WIDTH + GAP, r.right + 8)) : vw - GAP;
    return { left: right - FLYOUT_WIDTH, bottom: TASKBAR + GAP, height: Math.min(FLYOUT_HEIGHT, vh - TASKBAR - GAP * 2) };
  }, [anchorRef]);
  const [geo, setGeo] = useState(compute);
  useLayoutEffect(() => {
    const onResize = () => setGeo(compute());
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [compute]);
  return geo;
}

const isTextField = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.type !== 'range';

function FlyoutPanel({ anchorRef }) {
  const rootRef = useRef(null);
  const searchRef = useRef(null);
  const conn = useFly((s) => s.conn);
  const tab = useFly((s) => s.tab);
  const geo = useAnchorGeometry(anchorRef);
  const [menu, setMenu] = useState(null);
  const [drop, setDrop] = useState(false);
  const dragDepth = useRef(0);
  const connected = conn === 'connected';
  // Sekmeler yalnız "bağlantı az önce kuruldu" anında gecikmeyle belirir; panel bağlıyken açılınca anında oradadır.
  const prevConn = useRef(conn);
  const justConnected = connected && prevConn.current !== 'connected';
  useEffect(() => {
    prevConn.current = conn;
  }, [conn]);

  // Dışarı tıklayınca kapan (tepsi ikonu kendi aç/kapa işini yapar; prototip denetimleri sayılmaz).
  useEffect(() => {
    const onDown = (event) => {
      const t = event.target;
      if (rootRef.current?.contains(t) || anchorRef.current?.contains(t) || t.closest?.('[data-keeps-flyout]')) return;
      const s = useFly.getState();
      if (!s.keepOpen) s.closeFlyout();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [anchorRef]);

  // Açılınca odak: Uygulamalar'daysa arama kutusu, değilse seçili sekme. Kapanınca odak tepsi ikonuna döner.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const s = useFly.getState();
      if (s.conn === 'connected' && s.tab === 'apps') searchRef.current?.focus({ preventScroll: true });
      else rootRef.current?.querySelector('[role="tab"][aria-selected="true"], button')?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      const active = document.activeElement;
      if (!active || active === document.body || rootRef.current?.contains(active)) anchorRef.current?.focus({ preventScroll: true });
    };
  }, [anchorRef]);

  const openContextMenu = useCallback((event, items, label) => {
    event.preventDefault();
    event.stopPropagation();
    const root = rootRef.current?.getBoundingClientRect();
    if (!root) return;
    let x = event.clientX;
    let y = event.clientY;
    if (!x && !y) {
      const r = event.currentTarget.getBoundingClientRect();
      x = r.left + 16;
      y = r.bottom - 4;
    }
    const width = 224;
    const height = items.reduce((h, it) => h + (it.separator ? 9 : it.heading ? 26 : it.sub ? 44 : 32), 8);
    setMenu({
      items,
      label,
      trigger: { current: event.currentTarget },
      left: Math.max(8, Math.min(x - root.left, root.width - width - 8)),
      top: Math.max(8, Math.min(y - root.top, root.height - height - 8)),
    });
  }, []);

  const ctx = useMemo(() => ({ rootRef, searchRef, openContextMenu }), [openContextMenu]);

  const onKeyDown = (event) => {
    const s = useFly.getState();
    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (s.phoneView) s.setPhoneView(null);
      else if (s.search && s.tab === 'apps') s.setSearch('');
      else s.closeFlyout();
      return;
    }
    if (connected && (event.ctrlKey || event.metaKey) && ['1', '2', '3'].includes(event.key)) {
      event.preventDefault();
      const next = TABS[Number(event.key) - 1];
      s.setTab(next);
      if (next === 'apps') requestAnimationFrame(() => searchRef.current?.focus());
      return;
    }
    if (connected && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      s.setMode(s.mode === 'desktop' ? 'window' : 'desktop');
      return;
    }
    if (connected && event.ctrlKey && event.key === 'Tab') {
      event.preventDefault();
      const at = TABS.indexOf(s.tab);
      s.setTab(TABS[(at + (event.shiftKey ? -1 : 1) + TABS.length) % TABS.length]);
      return;
    }
    if (event.key === 'Tab') {
      // Odak tuzağı: Tab panelin içinde döner.
      const focusables = [...rootRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter(
        (el) => el.offsetParent !== null && el.tabIndex !== -1,
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    // Yaz-ara: panel açıkken herhangi bir harfe basmak Uygulamalar'da aramayı başlatır.
    if (connected && !s.phoneView && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTextField(event.target)) {
      event.preventDefault();
      s.setSearch((s.tab === 'apps' ? s.search : '') + event.key);
      s.setTab('apps');
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };

  const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  const dragHandlers = {
    onDragEnter: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDrop(true);
    },
    onDragOver: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDrop(false);
    },
    onDrop: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDrop(false);
      const s = useFly.getState();
      if (s.conn !== 'connected') {
        s.showToast('Yüklenemedi: telefon bağlı değil', 'danger');
        return;
      }
      s.dropFiles([...e.dataTransfer.files]);
    },
  };

  return (
    <FlyoutContext.Provider value={ctx}>
      <motion.div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-label="OpenDeX hızlı panel"
        data-flyout
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.167, ease: [0, 0, 0, 1] } }}
        exit={{ opacity: 0, y: 4, transition: { duration: 0.12, ease: [0.4, 0, 1, 1] } }}
        style={{ position: 'fixed', left: geo.left, bottom: geo.bottom, width: FLYOUT_WIDTH, height: geo.height, boxShadow: 'var(--flyout-shadow)' }}
        className="fly-surface z-[60] flex select-none flex-col overflow-hidden rounded-flyout border border-border/80 bg-flyout/[0.92] text-foreground backdrop-blur-[30px] backdrop-saturate-[1.4]"
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          if (!isTextField(e.target)) e.preventDefault();
        }}
        {...dragHandlers}
      >
        <FlyoutHeader />
        {connected ? (
          <>
            <motion.div initial={justConnected ? { opacity: 0, y: 4 } : false} animate={{ opacity: 1, y: 0, transition: { delay: 0.15, duration: 0.18 } }}>
              <FlyoutTabs tab={tab} />
            </motion.div>
            <Panes tab={tab} />
          </>
        ) : (
          <div className="relative min-h-0 flex-1 border-t border-border/70">
            <ScrollArea>
              <ConnectPane />
            </ScrollArea>
          </div>
        )}
        <FlyoutToast />

        <AnimatePresence>
          {menu && (
            <Menu
              key="ctx"
              label={menu.label}
              items={menu.items}
              triggerRef={menu.trigger}
              onClose={() => setMenu(null)}
              origin="top left"
              style={{ left: menu.left, top: menu.top }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>{drop && <DropOverlay key="drop" connected={connected} />}</AnimatePresence>
      </motion.div>
    </FlyoutContext.Provider>
  );
}

function FlyoutTabs({ tab }) {
  const windows = useFly((s) => s.windows);
  const focusedId = useFly((s) => s.focusedId);
  const device = useFly((s) => s.device);
  const setTab = useFly((s) => s.setTab);
  const target = resolveTarget(windows, focusedId);
  const targetName = target ? (appByPkg(target.pkg) ?? PHONE_SCREEN).name : 'Pencere';
  // Sıra TABS ile aynı: Telefon (ana sayfa) · Uygulamalar · Pencere.
  const tabs = [
    {
      id: 'phone',
      label: 'Telefon',
      icon: <Smartphone className="size-4" strokeWidth={1.9} />,
      badge: phoneNeedsAttention(device) ? 'Dikkat: pil, ısı ya da bağlantı' : undefined,
    },
    { id: 'apps', label: 'Uygulamalar', icon: <LayoutGrid className="size-4" strokeWidth={1.9} /> },
    {
      id: 'window',
      label: targetName,
      ariaLabel: target ? `Pencere: ${targetName}` : 'Pencere',
      title: target ? `Pencere: ${targetName}` : 'Pencere',
      icon: target ? <AppGlyph pkg={target.pkg} size={16} /> : <AppWindow className="size-4" strokeWidth={1.9} />,
    },
  ];
  return <UnderlineTabs tabs={tabs} active={tab} onChange={setTab} idPrefix="fly" label="Hızlı panel bölümleri" />;
}

function Panes({ tab }) {
  const prev = useRef(tab);
  const dir = Math.sign(TABS.indexOf(tab) - TABS.indexOf(prev.current)) || 1;
  useEffect(() => {
    prev.current = tab;
  }, [tab]);
  return (
    <div className="relative min-h-0 flex-1">
      <TabPane id="apps" active={tab === 'apps'} dir={dir}>
        <AppsPane />
      </TabPane>
      <TabPane id="phone" active={tab === 'phone'} dir={dir}>
        <PhonePane />
      </TabPane>
      <TabPane id="window" active={tab === 'window'} dir={dir}>
        <WindowPane />
      </TabPane>
    </div>
  );
}

// Üç sekme gövdesi de bağlı kalır (yalnız `hidden`): kaydırma konumu ve arama sekme değişince kaybolmaz.
function TabPane({ id, active, dir, children }) {
  const controls = useAnimationControls();
  const initial = useRef(true);
  useEffect(() => {
    if (initial.current) {
      initial.current = false;
      return;
    }
    if (!active) return;
    controls.set({ opacity: 0, x: 12 * dir });
    controls.start({ opacity: 1, x: 0, transition: { duration: 0.16, ease: [0, 0, 0, 1] } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  return (
    <div role="tabpanel" id={`fly-pane-${id}`} aria-labelledby={`fly-tab-${id}`} hidden={!active} className="absolute inset-0">
      <motion.div animate={controls} className="h-full">
        <ScrollArea>{children}</ScrollArea>
      </motion.div>
    </div>
  );
}

function FlyoutToast() {
  const toast = useFly((s) => s.toast);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => useFly.getState().clearToast(toast.id), 2800);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-40 flex justify-center" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: [0, 0, 0, 1] } }}
            exit={{ opacity: 0, y: 4, transition: { duration: 0.12 } }}
            className={cn(
              'flex max-w-full items-center gap-2 rounded-[7px] px-3 py-2 text-[11.5px] font-semibold shadow-[0_8px_24px_-6px_rgb(0_0_0/0.35)]',
              toast.tone === 'warning' && 'bg-warning text-warning-foreground',
              toast.tone === 'danger' && 'bg-destructive text-destructive-foreground',
              (!toast.tone || toast.tone === 'neutral') && 'bg-primary text-primary-foreground',
            )}
          >
            {toast.tone && toast.tone !== 'neutral' && <CircleAlert className="size-4 shrink-0" strokeWidth={2.2} />}
            <span className="min-w-0">{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function DropOverlay({ connected }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.12 } }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
      className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-flyout/85 p-3 backdrop-blur-[3px]"
    >
      <div
        className={cn(
          'flex size-full flex-col items-center justify-center rounded-[6px] border-2 border-dashed text-center',
          connected ? 'border-primary/40' : 'border-destructive/40',
        )}
      >
        <motion.span
          initial={{ y: 4 }}
          animate={{ y: [4, -2, 4] }}
          transition={{ repeat: Infinity, duration: 1.4, ease: 'easeInOut' }}
          className={cn(
            'mb-3 flex size-12 items-center justify-center rounded-full',
            connected ? 'bg-primary text-primary-foreground' : 'bg-destructive/12 text-destructive',
          )}
        >
          <Upload className="size-5" strokeWidth={2} />
        </motion.span>
        <p className="text-[14px] font-semibold">{connected ? 'Telefona gönder' : 'Telefon bağlı değil'}</p>
        <p className="mt-1 max-w-[240px] text-[11.5px] text-muted-foreground">
          {connected ? 'Bırak. APK ise telefona kurulur; değilse İndirilenler’e gider.' : 'Önce bağlan, sonra dosyayı yeniden bırak.'}
        </p>
      </div>
    </motion.div>
  );
}
