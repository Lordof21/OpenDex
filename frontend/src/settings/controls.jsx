// Ayarlar penceresinin bileşen kütüphanesi, tepsi panelinin (flyout) dilinde: kartlar, mürekkep (primary) seçim, seçimler
// arasında KAYAN mürekkep, ikonu kendisi oynayan anahtarlar. Açıklama seçeneğin içinden çıkar, grubun altındaki TEK satıra
// iner: üstüne gelinen seçeneği, yoksa seçili olanı anlatır (bir değer bir kez okunur). Her ayar `data-setting-id` taşır:
// arama sonucu o satıra kaydırıp vurgular. Yerleşim (`wide | rail | narrow`) bağlamdan gelir; dar pencerede seçimler tek sütun.

import React, { createContext, useContext, useId, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown, Info, Lightbulb, TriangleAlert } from 'lucide-react';
import { SwitchThumb } from '../ui/Switch.jsx';
import { PrecisionSlider } from '../ui/PrecisionSlider.jsx';
import { Kick } from '../ui/Kick.jsx';
import { EASE } from '../ui/motion.js';
import { cn } from '../lib/utils.js';
import { fold, settingItem } from './settingsModel.js';
import { t } from '../i18n/index.js';

// ───────────────────────────────────────────────────────────────────────────────────────── Bağlam

const SettingsUiContext = createContext({ layout: 'wide', flashId: null });
export const SettingsUiProvider = SettingsUiContext.Provider;
export const useSettingsUi = () => useContext(SettingsUiContext);

const flashClass = (flashId, id) => (id && flashId === id ? 'settings-flash' : '');

/** Bir kart: ayarlar penceresinin her kutusu bu yüzeyi paylaşır. */
export const SETTINGS_CARD = 'rounded-2xl border border-border/70 bg-card shadow-xs';
/** Mürekkebin seçenekten seçeneğe kayışı: hızlı varır, uzun oturur, taşmaz. */
const INK_SPRING = { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 };

// ───────────────────────────────────────────────────────────────────────────────────────── Sayfa iskeleti

/** Bölüm sayfası: ikon mürekkep dairede (sayfa açılınca küçük bir dönüşle oturur), başlık maskesinden yükselir. */
export function Page({ icon: Icon, title, subtitle, actions, children }) {
  const { layout } = useSettingsUi();
  const reduce = useReducedMotion();
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[720px] flex-col gap-4 break-words">
      {layout !== 'narrow' && (
        <header className="flex items-center gap-3.5 pb-1">
          {Icon && (
            <motion.span
              className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-xs"
              aria-hidden="true"
              initial={reduce ? false : { rotate: -24, scale: 0.7 }}
              animate={{ rotate: 0, scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 16, mass: 0.7 }}
            >
              <Icon className="size-5" strokeWidth={1.8} />
            </motion.span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="overflow-hidden pb-[0.08em] text-[20px] font-semibold leading-[24px] tracking-[-0.02em] text-foreground">
              <motion.span className="block" initial={reduce ? false : { y: '105%' }} animate={{ y: 0 }} transition={{ duration: 0.5, ease: EASE.enter }}>
                {title}
              </motion.span>
            </h2>
            {subtitle && <p className="mt-0.5 text-[12px] leading-[17px] text-muted-foreground">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}

/** Başlıklı kart grubu: satırlar ince çizgiyle ayrılır. */
export function Group({ title, description, children, className }) {
  return (
    <section aria-label={title} className={cn('space-y-1.5', className)}>
      {(title || description) && (
        <div className="px-1">
          {title && <h3 className="text-[11.5px] font-semibold text-muted-foreground">{title}</h3>}
          {description && <p className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground">{description}</p>}
        </div>
      )}
      <div className={cn(SETTINGS_CARD, 'divide-y divide-border/60 overflow-hidden')}>{children}</div>
    </section>
  );
}

// ───────────────────────────────────────────────────────────────────────────────────────── Küçük parçalar

export function Chip({ tone = 'muted', children, className, ...rest }) {
  const tones = {
    muted: 'bg-muted text-muted-foreground',
    primary: 'bg-primary text-primary-foreground',
    success: 'bg-status-active/15 text-status-active',
    warning: 'bg-warning/15 text-warning',
  };
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-[13px]', tones[tone] || tones.muted, className)} {...rest}>
      {children}
    </span>
  );
}

/** Bir okuma değeri mürekkep hapta; değer değişince yenisi aşağıdan yükselir (eskisi beklemeden gider: bir değer bir kez). */
export function Readout({ children, className }) {
  const settled = React.useRef(false);
  React.useEffect(() => { settled.current = true; }, []);
  return (
    <span className={cn('relative inline-flex h-6 shrink-0 items-center overflow-hidden rounded-full bg-primary px-2.5 text-[11px] font-semibold tabular-nums text-primary-foreground', className)}>
      <motion.span key={String(children)} initial={settled.current ? { y: '100%', opacity: 0 } : false} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.28, ease: EASE.enter }}>
        {children}
      </motion.span>
    </span>
  );
}

/** Uzun teknik açıklama için kademeli açılım ("Ayrıntılar"): varsayılan kapalı; açılırken yüksekliği akar. */
export function Disclosure({ label = t('settings.ayrintilar'), children, className }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronDown className={cn('size-3 transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
        {label}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ height: INK_SPRING, opacity: { duration: 0.18 } }}
            className="overflow-hidden"
          >
            <div className="mt-1 rounded-xl bg-muted px-3 py-2 text-[11px] leading-[16px] text-muted-foreground">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Öneri / uyarı / bilgi bandı (tek eylemli). */
export function Callout({ tone = 'info', title, children, action, className }) {
  const Icon = tone === 'warn' ? TriangleAlert : tone === 'tip' ? Lightbulb : Info;
  const palette = tone === 'warn'
    ? 'border-warning/40 bg-warning/10 [&_.callout-icon]:text-warning'
    : 'border-border/70 bg-card [&_.callout-icon]:text-foreground';
  return (
    <div role={tone === 'warn' ? 'alert' : 'note'} className={cn('flex items-start gap-2.5 rounded-2xl border px-3.5 py-3', palette, className)}>
      <Icon className="callout-icon mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="text-[12px] font-semibold leading-[16px] text-foreground">{title}</p>}
        <div className={cn('text-[11px] leading-[16px] text-muted-foreground', title && 'mt-0.5')}>{children}</div>
      </div>
      {action}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────────────────── Anahtar satırı

/**
 * Tek satırlık aç/kapa. Tamamı bir <button aria-pressed>; `item` kayıt defterindeki kimlik (başlık/açıklama oradan gelir,
 * arama dizini ile aynı kaynak). Açılınca ikon dairesi ortadan mürekkeple dolar ve ikon bir dönüş yapar. `detail` verilirse
 * satırın altında "Ayrıntılar" açılımı çıkar. `asSwitch`: satır bir anahtar olarak duyurulur (role="switch", aria-checked).
 */
export function ToggleRow({ item, icon: Icon, title, description, detail, badge, checked, onToggle, disabled = false, asSwitch = false }) {
  const meta = item ? settingItem(item) : null;
  const { flashId } = useSettingsUi();
  const label = title ?? meta?.title;
  const text = description ?? meta?.description;
  return (
    <div data-setting-id={item} className={cn('transition-colors', flashClass(flashId, item))}>
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        {...(asSwitch ? { role: 'switch', 'aria-checked': Boolean(checked), 'aria-label': label } : { 'aria-pressed': Boolean(checked) })}
        className="group flex w-full cursor-pointer items-start gap-3 px-3.5 py-3 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {Icon && (
          <span className={cn('relative grid size-8 shrink-0 place-items-center rounded-full transition-colors duration-200', checked ? 'text-primary-foreground' : 'bg-muted text-muted-foreground group-hover:text-foreground')} aria-hidden="true">
            <AnimatePresence initial={false}>
              {checked && <motion.span className="absolute inset-0 rounded-full bg-primary" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={INK_SPRING} />}
            </AnimatePresence>
            <Kick on={Boolean(checked)} className="relative"><Icon className="size-4" strokeWidth={1.9} /></Kick>
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12.5px] font-semibold leading-[17px] text-foreground">{label}</span>
            {badge && <Chip tone="primary">{badge}</Chip>}
          </span>
          {text && <span className="mt-0.5 block text-[11.5px] leading-[16px] text-muted-foreground">{text}</span>}
        </span>
        <SwitchThumb checked={checked} className="mt-1.5" />
      </button>
      {detail && <Disclosure className="px-3.5 pb-2.5 pl-[3.6rem]">{detail}</Disclosure>}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────────────────── Seçim kutuları

/**
 * Seçim kutusu: ikon + ad (+ kısa etiket). Seçili kutunun mürekkebi grubun içinde seçenekten seçeneğe KAYAR (`layoutId`, grubun
 * LayoutGroup'u ad alanını ayırır); seçilen kutunun ikonu bir dönüş yapar. Açıklama kutuda değil, grubun anlam satırındadır
 * (`onHover`); fare imlecindeki ipucu (title) yine tamamını söyler. `option.unavailable`: seçilemez; nedeni okunabilsin diye
 * odaklanabilir kalır (`disabled` değil).
 */
export function ChoiceCard({ option, selected, onSelect, icon: Icon, flash = false, onHover }) {
  const hover = onHover
    ? { onPointerEnter: () => onHover(true), onPointerLeave: () => onHover(false), onFocus: () => onHover(true), onBlur: () => onHover(false) }
    : {};
  return (
    <button
      type="button"
      onClick={() => { if (!option.unavailable) onSelect(option.value); }}
      aria-pressed={selected}
      aria-disabled={option.unavailable || undefined}
      title={option.description}
      data-option-value={String(option.value)}
      {...hover}
      className={cn(
        'group relative flex min-h-[48px] min-w-0 items-center rounded-xl px-3 py-2.5 text-left outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring',
        option.unavailable ? 'cursor-not-allowed' : 'cursor-pointer active:scale-[0.98]',
        // The chosen one sits above its neighbours: its ink travels OVER them in both directions (later siblings would
        // otherwise paint over it when it moves back to the left).
        selected ? 'z-10' : 'z-0',
        flash && 'settings-flash-option',
      )}
    >
      <span aria-hidden="true" className={cn('absolute inset-0 rounded-xl bg-muted transition-colors duration-150', !option.unavailable && 'group-hover:bg-accent')} />
      {selected && <motion.span layoutId="choice-ink" aria-hidden="true" className="absolute inset-0 rounded-xl bg-primary shadow-xs" transition={INK_SPRING} />}
      <span className={cn('relative flex min-w-0 flex-1 items-center gap-2', option.unavailable && !selected && 'opacity-55')}>
        {Icon && (
          <Kick on={selected} className={cn('shrink-0 transition-colors duration-300', selected ? 'text-primary-foreground' : 'text-muted-foreground group-hover:text-foreground')}>
            <Icon className="size-4" strokeWidth={1.9} />
          </Kick>
        )}
        <span className={cn('min-w-0 flex-1 text-[12px] font-semibold leading-[16px] transition-colors duration-300', selected ? 'text-primary-foreground' : 'text-foreground')}>{option.label}</span>
        {option.tag && (
          <span className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-semibold leading-4 tabular-nums transition-colors duration-300', selected ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-background/70 text-muted-foreground')}>
            {option.tag}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * Başlıklı seçim grubu (<section>): üstte başlık + okuma hapı, altında kutu ızgarası, en altta anlam satırı. `columns` EN ÇOK
 * sütundur; yerleşim dar oldukça azalır (rail: ≤2, narrow: 1). `value` seçili değerin dizgesi; `onChange(value)`.
 */
export function ChoiceGroup({ item, icon: Icon, title, subtitle, options, value, onChange, columns = 2, optionIcons, readout, children, detail }) {
  const meta = item ? settingItem(item) : null;
  const { layout, flashId, flashOptions } = useSettingsUi();
  const [hovered, setHovered] = useState(null);
  const groupId = useId();
  const cols = layout === 'narrow' ? 1 : layout === 'rail' ? Math.min(columns, 2) : columns;
  // Arama bir seçeneği bulduysa vurgu o kutulardadır; grubun kendisi sönük kalır (göz doğrudan kutuya gitsin).
  const optionFlash = item && flashId === item && flashOptions?.length ? flashOptions.map(String) : null;
  const chosen = options.find((option) => option.value === value);
  const said = options.find((option) => option.value === hovered) ?? chosen;
  const explains = options.some((option) => option.description);
  return (
    <section data-setting-id={item} className={cn(SETTINGS_CARD, 'p-3.5 transition-colors', !optionFlash && flashClass(flashId, item))}>
      <div className="mb-3 flex items-start gap-2.5">
        {Icon && <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <h3 className="text-[12.5px] font-semibold leading-[17px] text-foreground">{title ?? meta?.title}</h3>
          {(subtitle ?? meta?.description) && <p className="mt-0.5 text-[11.5px] leading-[16px] text-muted-foreground">{subtitle ?? meta?.description}</p>}
        </div>
        {readout != null && readout !== '' && <Readout className="-mt-0.5">{readout}</Readout>}
      </div>
      <LayoutGroup id={`choice-${item ?? groupId}`}>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {options.map((option) => (
            <ChoiceCard
              key={String(option.value)}
              option={option}
              selected={value === option.value}
              onSelect={onChange}
              icon={optionIcons?.[option.value]}
              flash={Boolean(optionFlash?.includes(String(option.value)))}
              onHover={(on) => setHovered((now) => (on ? option.value : now === option.value ? null : now))}
            />
          ))}
        </div>
      </LayoutGroup>
      {/* Bir seçeneğin ne yaptığı, bir kez: imleçteki, yoksa seçili olan. Satır yerini korur: başka kutuya gitmek bir şeyi oynatmaz. */}
      {explains && (
        <p data-testid="choice-meaning" className={cn('mt-2 min-h-[32px] px-1 text-[11px] leading-[16px] transition-colors', said !== chosen ? 'text-foreground' : 'text-muted-foreground')}>
          {said?.description ?? ''}
        </p>
      )}
      {children}
      {detail && <Disclosure className="mt-1">{detail}</Disclosure>}
    </section>
  );
}

/** Kaydırıcı kutusu: başlık + mürekkep okuma hapı + hassas kaydırıcı (seçim grubunun yanında ince ayar). */
export function SliderField({ item, title, readout, children }) {
  const { flashId } = useSettingsUi();
  return (
    <div data-setting-id={item} className={cn(SETTINGS_CARD, 'p-3.5 transition-colors', flashClass(flashId, item))}>
      <div className="mb-2.5 flex items-center justify-between gap-3 text-[12px] font-semibold">
        <span className="text-foreground">{title}</span>
        <Readout>{readout}</Readout>
      </div>
      {children}
    </div>
  );
}

export { PrecisionSlider };

// ───────────────────────────────────────────────────────────────────────────────────────── Arama vurgusu

/** `text` içinde sorgu sözcüklerini (aksan/harf duyarsız) <mark> ile vurgular. */
export function Highlight({ text, query }) {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return text;
  const lower = fold(text);
  const ranges = [];
  for (const token of tokens) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(token, from);
      if (at < 0) break;
      ranges.push([at, at + token.length]);
      from = at + token.length;
    }
  }
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  const parts = [];
  let cursor = 0;
  merged.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={index} className="rounded-xl bg-primary/20 px-px text-foreground">{text.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
