// Pencere sekmesi — "odaktaki uygulamayı yönet". Üstte hedef kartı (▾ ile diğer açık uygulamalar), altında yapışkan
// alt menü: Kontrol · Yoğunluk · Görüntü (YALNIZ BU UYGULAMA) | Genel (TÜM UYGULAMALAR). Hızlı DeX'in bütün ayarları
// burada; "Bu pencere" ayarları uygulamaya yazılır ve "Genele uy" diyen her şey Genel bölümünü izler.
import { AnimatePresence, motion } from 'framer-motion';
import { AppWindow, ChevronDown, ChevronLeft, Gauge, Globe, Monitor, SlidersHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';
import { appName } from '../../mock/apps.js';
import { useFlyoutContext } from '../FlyoutContext.js';
import { resolveTarget, windowStatus } from '../model.js';
import { useFly } from '../store.js';
import { AppGlyph } from '../ui/AppGlyph.jsx';
import { IconButton, QuietButton } from '../ui/controls.jsx';
import { Menu } from '../ui/Menu.jsx';
import { ControlSection } from './window/ControlSection.jsx';
import { DensitySection } from './window/DensitySection.jsx';
import { DisplaySection } from './window/DisplaySection.jsx';
import { GeneralSection } from './window/GeneralSection.jsx';

const nameOf = appName;

const SECTIONS = [
  { id: 'control', label: 'Kontrol', icon: SlidersHorizontal },
  { id: 'density', label: 'Yoğunluk', icon: Gauge },
  { id: 'display', label: 'Görüntü', icon: Monitor },
  { id: 'general', label: 'Genel', icon: Globe, global: true },
];

const fade = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.16, ease: [0, 0, 0, 1] } },
  exit: { opacity: 0, transition: { duration: 0.08 } },
};

export function WindowPane() {
  const windows = useFly((s) => s.windows);
  const focusedId = useFly((s) => s.focusedId);
  const section = useFly((s) => s.windowSection);
  const target = resolveTarget(windows, focusedId);
  const [showGeneral, setShowGeneral] = useState(false);

  if (!target) {
    return showGeneral ? (
      <div className="pb-5">
        <div data-sticky-head className="fly-sticky sticky top-0 z-10 flex h-12 items-center gap-1 px-2">
          <IconButton label="Geri" onClick={() => setShowGeneral(false)}>
            <ChevronLeft className="size-[18px]" strokeWidth={2.2} />
          </IconButton>
          <h3 className="text-[13px] font-semibold">Tüm uygulamaların ayarları</h3>
        </div>
        <div className="px-4 pt-3">
          <GeneralSection />
        </div>
      </div>
    ) : (
      <EmptyWindow onGeneral={() => setShowGeneral(true)} />
    );
  }

  const Section = { control: ControlSection, density: DensitySection, display: DisplaySection, general: GeneralSection }[section];

  return (
    <div className="pb-5">
      <div className="px-4 pt-3">
        <TargetCard target={target} windows={windows} />
      </div>
      <SectionNav target={target} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={section} {...fade} className="px-4">
          <Section target={target} />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function SectionNav({ target }) {
  const section = useFly((s) => s.windowSection);
  const setSection = useFly((s) => s.setWindowSection);
  const ref = useRef(null);
  const btns = useRef([]);
  const name = nameOf(target.pkg);
  const current = SECTIONS.find((s) => s.id === section);

  const go = (id) => {
    setSection(id);
    // Uzun bir bölümün ortasındaysan yeni bölüm başından açılsın: menü panelin tepesine yaslanır.
    const pane = ref.current?.closest('[data-scroll-pane]');
    if (pane && pane.scrollTop > ref.current.offsetTop) pane.scrollTop = ref.current.offsetTop;
  };
  const onKeyDown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const at = SECTIONS.findIndex((s) => s.id === section);
    const next = (at + (e.key === 'ArrowRight' ? 1 : -1) + SECTIONS.length) % SECTIONS.length;
    go(SECTIONS[next].id);
    btns.current[next]?.focus();
  };

  return (
    <div ref={ref} data-sticky-head className="fly-sticky sticky top-0 z-10 px-4 pb-3 pt-3">
      {/* İz 32 px (26 px düğme + 2 × 3 px); iç köşe 5 = 8 − 3. "Genel" kapsam değiştirdiği için önünde 1 px ayraç. */}
      <div role="tablist" aria-label="Pencere bölümleri" onKeyDown={onKeyDown} className="relative flex rounded-[8px] bg-accent/45 p-[3px]">
        {SECTIONS.map((s, i) => {
          const selected = s.id === section;
          const Icon = s.icon;
          return (
            <div key={s.id} className="flex min-w-0 flex-1 items-stretch">
              {s.global && <span aria-hidden="true" className="mx-[3px] my-[6px] w-px shrink-0 bg-border" />}
              <button
                ref={(el) => (btns.current[i] = el)}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => go(s.id)}
                title={s.global ? 'Tüm uygulamalar için' : `Yalnız ${name} için`}
                className={cn(
                  'fly-focus relative z-0 flex h-[26px] min-w-0 flex-1 items-center justify-center gap-1 rounded-[5px] text-[11px] font-semibold transition-colors',
                  selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {selected && (
                  <motion.span
                    layoutId="fly-win-section"
                    transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                    className="absolute inset-0 -z-10 rounded-[5px] bg-flyout shadow-[0_1px_2px_rgb(0_0_0/0.1),0_0_0_1px_rgb(0_0_0/0.04)]"
                  />
                )}
                <Icon className="size-[13px] shrink-0" strokeWidth={selected ? 2.2 : 1.9} />
                <span className="truncate">{s.label}</span>
              </button>
            </div>
          );
        })}
      </div>
      <p className="mt-2 flex h-4 items-center gap-1.5 truncate text-[10.5px] leading-4 text-muted-foreground">
        {current?.global ? (
          <>
            <Globe className="size-3 shrink-0" strokeWidth={2} />
            <span className="truncate">
              <b className="font-semibold text-foreground/80">Tüm uygulamalar</b> · yeni pencereler ve «Genele uy» diyenler
            </span>
          </>
        ) : (
          <>
            <AppGlyph pkg={target.pkg} size={12} />
            <span className="truncate">
              Yalnız <b className="font-semibold text-foreground/80">{name}</b> için · uygulamaya kaydedilir
            </span>
          </>
        )}
      </p>
    </div>
  );
}

function TargetCard({ target, windows }) {
  const api = useFly.getState();
  const settings = useFly((s) => s.settings);
  const movingTo = useFly((s) => s.moving[target.id]);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const many = windows.length > 1;
  const name = nameOf(target.pkg);
  const status = movingTo === 'phone' ? 'Telefona aktarılıyor…' : movingTo === 'pc' ? 'Bilgisayara alınıyor…' : windowStatus(target, settings);

  const content = (
    <>
      <AppGlyph pkg={target.pkg} size={32} badge={target.location === 'phone' ? 'phone' : target.playing ? 'playing' : undefined} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold leading-5">{name}</span>
        <span className="block truncate text-[11px] leading-4 text-muted-foreground" aria-live="polite">
          {status}
        </span>
      </span>
      {many && (
        <span className="flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-muted-foreground">
          {windows.findIndex((w) => w.id === target.id) + 1}/{windows.length}
          <ChevronDown className={cn('size-4 transition-transform duration-150', open && 'rotate-180')} strokeWidth={2.2} />
        </span>
      )}
    </>
  );
  // 56 px: ikon 32 + ad 20 / durum 16 satırları, 12 px yan boşluk.
  const cardClass = 'flex h-14 w-full items-center gap-3 rounded-[8px] border border-border/60 bg-flyout-card px-3 text-left';

  return (
    <div className="relative">
      {many ? (
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Yönetilen uygulama: ${name}. Değiştir`}
          onClick={() => setOpen((o) => !o)}
          className={cn(cardClass, 'fly-focus transition-colors duration-150 hover:bg-accent/35')}
        >
          {content}
        </button>
      ) : (
        <div className={cardClass}>{content}</div>
      )}
      <AnimatePresence>
        {open && (
          <Menu
            label="Açık uygulamalar"
            triggerRef={triggerRef}
            onClose={() => setOpen(false)}
            width={344}
            origin="top center"
            style={{ top: 'calc(100% + 6px)', left: 0 }}
            items={[
              { heading: 'Açık uygulamalar' },
              ...windows.map((w) => ({
                id: w.id,
                label: nameOf(w.pkg),
                sub: windowStatus(w, settings),
                glyph: <AppGlyph pkg={w.pkg} size={22} />,
                checked: w.id === target.id,
                onSelect: () => api.setTarget(w.id),
              })),
            ]}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function EmptyWindow({ onGeneral }) {
  const api = useFly.getState();
  const { searchRef } = useFlyoutContext();
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-8 text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-full bg-flyout-card text-muted-foreground ring-1 ring-border/60">
        <AppWindow className="size-6" strokeWidth={1.6} />
      </span>
      <p className="text-[13px] font-semibold">Açık pencere yok</p>
      <p className="mt-1 text-[11.5px] leading-[17px] text-muted-foreground">
        Bir uygulama açınca konumunu, sesini, yoğunluğunu ve görüntüsünü burada yönetirsin.
      </p>
      <QuietButton
        className="mt-4 px-3"
        onClick={() => {
          api.setTab('apps');
          requestAnimationFrame(() => searchRef.current?.focus());
        }}
      >
        Uygulamalara git
      </QuietButton>
      <button
        type="button"
        onClick={onGeneral}
        className="fly-focus mt-2 inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
      >
        <Globe className="size-3.5" strokeWidth={2} />
        Tüm uygulamaların ayarları
      </button>
    </div>
  );
}
