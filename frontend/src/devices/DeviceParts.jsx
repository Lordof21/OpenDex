// Cihaz yöneticisinin küçük görsel parçaları: cihaz simgesi (durum noktasıyla), hat seçici (USB | Wi-Fi), port düzenleyici,
// ilerleme şeridi ve satır içi not.
import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, Check, Info, Loader2, LockKeyhole, LockKeyholeOpen, Pencil, Smartphone, Tablet, Usb, Wifi } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { LINK_USB, LINK_WIFI, WAY_PLAIN, savedWay } from './deviceModel.js';
import { InkFill, TILE } from '../ui/Bento.jsx';
import { REASON_TEXT, SAVED_WAY_TEXT, TONE_DOT, WAY_TEXT, linkLabel, statusLine } from './deviceText.js';
import { DEFAULT_TCP_PORT } from './deviceHubStore.js';
import { t } from '../i18n/index.js';
import { isImeKey } from '../lib/ime.js';

const PULSING = new Set(['binding', 'switching', 'reconnecting']);

export const EASE = [0.22, 1, 0.36, 1];
/** Yerinde açılıp kapanan şerit (not, onay, uyarı): yükseklik + opaklık. */
export const COLLAPSE = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: 'auto' },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.18, ease: EASE },
};

/** Cihaz simgesi + sağ altta durum noktası. Etkin cihazda çerçeve durum rengini alır. */
export function DeviceGlyph({ group, size = 'md', className }) {
  const { tone } = statusLine(group);
  const Icon = group?.tablet ? Tablet : Smartphone;
  const dot = group?.status === 'saved' ? null : TONE_DOT[tone];
  return (
    <span
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full bg-background text-foreground shadow-xs ring-1 transition-colors duration-200',
        size === 'lg' ? 'size-10' : size === 'sm' ? 'size-8' : 'size-9',
        group?.active && group.status === 'connected' ? 'ring-status-active/45' : 'ring-border/70',
        !group?.live && !group?.active && 'text-muted-foreground',
        className,
      )}
      aria-hidden="true"
    >
      <Icon className={size === 'lg' ? 'size-5' : 'size-4'} strokeWidth={1.8} />
      {dot && (
        <span className="absolute -bottom-px -right-px grid size-3 place-items-center rounded-full bg-popover">
          <span className={cn('size-[7px] rounded-full', dot, PULSING.has(group.status) && 'animate-pulse')} />
        </span>
      )}
    </span>
  );
}

/** Hattın küçük etiketi ("USB" / "Wi-Fi"); kullanılamayan hat soluk. */
export function LinkChip({ link, className }) {
  const Icon = link.transport === LINK_WIFI ? Wifi : Usb;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[11px] font-semibold',
        link.state === 'device' ? 'bg-foreground/[0.06] text-foreground/75' : 'bg-transparent text-muted-foreground/70 ring-1 ring-border/60',
        className,
      )}
      title={link.serial}
    >
      <Icon className="size-2.5" strokeWidth={2.2} />
      {linkLabel(link.transport)}
    </span>
  );
}

/** The way "reconnect" takes to a saved phone: a closed lock is an encrypted one. */
export function SavedWayChip({ group }) {
  const way = savedWay(group);
  if (!way) return null;
  const [name, meaning] = SAVED_WAY_TEXT[way]();
  const Icon = way === WAY_PLAIN ? LockKeyholeOpen : LockKeyhole;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-foreground/[0.06] px-1.5 py-px text-[11px] font-semibold text-foreground/75" title={meaning}>
      <Icon className="size-2.5" strokeWidth={2.2} />
      {name}
    </span>
  );
}

/**
 * USB | Wi-Fi seçici: iki karo. Seçili hat mürekkep; altında ne durumda olduğu yazar. Hedef seçenek tıklanınca `onPick(link)`. Kullanılamayan seçenek
 * odaklanabilir kalır (aria-disabled) ve nedeni ipucunda yazar — devre dışı düğmeye fare ipucu gösterilemezdi.
 */
export function LinkSwitcher({ choices, pending, onPick, className }) {
  const reduce = useReducedMotion();
  const pillId = useId();
  if (!choices) return null;
  return (
    <div
      role="radiogroup"
      aria-label={t('devices.link_switcher')}
      // ←/→ move the focus between the two links; switching stays an explicit Enter / Space / click (it is not cheap).
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const radios = [...event.currentTarget.querySelectorAll('[role="radio"]')];
        const at = radios.indexOf(document.activeElement);
        if (at < 0) return;
        event.preventDefault();
        radios[(at + (event.key === 'ArrowRight' ? 1 : -1) + radios.length) % radios.length]?.focus();
      }}
      className={cn('relative grid grid-cols-2 gap-2', className)}
    >
      {[LINK_USB, LINK_WIFI].map((link) => {
        const selected = choices.current === link;
        const { available, reason } = choices[link];
        const going = pending === link;
        const Icon = link === LINK_WIFI ? Wifi : Usb;
        const tip = !selected && !available && reason
          ? REASON_TEXT[reason]?.()
          : !selected && available && link === LINK_WIFI && choices[link].opens5555 ? t('wifisafety.tooltip_5555') : undefined;
        return (
          <button
            key={link}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={!selected && !available ? true : undefined}
            data-tooltip={tip}
            onClick={() => {
              if (!selected && available && !pending) onPick(link);
            }}
            className={cn(
              TILE,
              'relative flex h-[60px] min-w-0 items-center gap-2.5 px-3 text-left outline-none transition-[color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring',
              selected ? 'z-10 border-transparent text-primary-foreground' : available ? 'cursor-pointer hover:bg-accent/50 active:scale-[0.97]' : 'cursor-not-allowed text-muted-foreground',
            )}
          >
            {/* The ink travels from the line that was in use to the new one. */}
            {selected && (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 }}
                style={{ borderRadius: 18 }}
                className="absolute -inset-px bg-primary"
              />
            )}
            <span className={cn('relative grid size-9 shrink-0 place-items-center rounded-full transition-colors duration-200', selected ? 'bg-primary-foreground text-primary' : 'bg-muted')}>
              {going ? <Loader2 className="size-[18px] animate-spin" /> : <Icon className="size-[18px]" strokeWidth={2} />}
            </span>
            <span className="relative min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold leading-[17px]">{linkLabel(link)}</span>
              <span className={cn('block truncate text-[11px] leading-[14px]', selected ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
                {selected ? t('common.bagli') : !available && reason ? REASON_TEXT[reason]?.() : t('common.baglan')}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The ways over Wi-Fi, one row each: which one carries the phone now, whether it is encrypted, one press to change. */
export function WayList({ ways, pending, onPick, className, rowClass }) {
  if (!ways.length) return null;
  return (
    <div role="radiogroup" aria-label={t('devices.way_title')} className={cn('flex flex-col gap-2', className)}>
      {ways.map(({ way, active, available }) => {
        const [name, meaning] = WAY_TEXT[way]();
        const Icon = way === WAY_PLAIN ? LockKeyholeOpen : LockKeyhole;
        return (
          <button
            key={way}
            type="button"
            role="radio"
            aria-checked={active}
            aria-disabled={!active && !available ? true : undefined}
            data-tooltip={!active && !available && way === WAY_PLAIN ? t('devices.reason_needs_cable') : undefined}
            onClick={() => { if (!active && available && !pending) onPick(way); }}
            className={cn(
              TILE, rowClass, 'relative flex items-center gap-3 px-3.5 py-3 text-left outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'text-primary-foreground' : available ? 'cursor-pointer hover:bg-accent/50 active:scale-[0.98]' : 'cursor-not-allowed opacity-55',
            )}
          >
            <InkFill on={active} />
            {/* An open lock is the one that warns. */}
            <Icon className={cn('relative size-5 shrink-0', way === WAY_PLAIN && !active && 'text-warning')} strokeWidth={1.8} aria-hidden="true" />
            <span className="relative min-w-0 flex-1">
              <span className="block text-[13px] font-semibold leading-[18px]">{name}</span>
              <span className={cn('mt-0.5 block text-[11.5px] leading-[15px]', active ? 'text-primary-foreground/70' : 'text-muted-foreground')}>{meaning}</span>
            </span>
            {pending === way ? <Loader2 className="relative size-4 shrink-0 animate-spin" /> : active && <Check className="relative size-4 shrink-0" strokeWidth={3} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

/** "Port 5555" — tıklanınca yerinde düzenlenir (Enter / dışarı tıklama kaydeder, Esc vazgeçer). */
export function PortChip({ port, onChange, disabled }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(port);
  const inputRef = useRef(null);
  const valid = (value) => /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;

  useEffect(() => {
    if (!editing) return undefined;
    inputRef.current?.select();
    return pushEscapeHandler(() => {
      setDraft(port);
      setEditing(false);
    });
  }, [editing, port]);

  const commit = () => {
    onChange(valid(draft) ? draft : DEFAULT_TCP_PORT);
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        inputMode="numeric"
        aria-label={t('devices.port_label')}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (isImeKey(e)) return;
          if (e.key === 'Enter') commit();
        }}
        className={cn(
          'h-5 w-14 rounded-full border bg-background px-1 text-center font-mono text-[11px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring',
          valid(draft) ? 'border-border' : 'border-destructive',
        )}
      />
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        setDraft(port);
        setEditing(true);
      }}
      data-tooltip={t('devices.port_tip')}
      className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      {t('devices.port_value', { port })}
      <Pencil className="size-2.5" />
    </button>
  );
}

/** Süresi bilinmeyen iş için ince ilerleme şeridi (index.css `.device-progress`). */
export function ProgressStrip({ active, className }) {
  return (
    <AnimatePresence initial={false}>
      {active && (
        <motion.span
          key="progress"
          role="progressbar"
          aria-label={t('devices.in_progress')}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className={cn('device-progress block h-0.5 rounded-full bg-foreground/10 text-foreground/60', className)}
        />
      )}
    </AnimatePresence>
  );
}

const NOTE_STYLE = {
  error: { icon: AlertCircle, cls: 'border-destructive/30 bg-destructive/[0.06] text-foreground', iconCls: 'text-destructive' },
  info: { icon: Info, cls: 'border-border/60 bg-muted/50 text-foreground', iconCls: 'text-muted-foreground' },
  success: { icon: Check, cls: 'border-status-active/30 bg-status-active/[0.07] text-foreground', iconCls: 'text-status-active' },
};

/** Eylemin sonucu, yapıldığı yerin hemen altında (deviceHubStore.notes). */
export function InlineNote({ note, className }) {
  const style = NOTE_STYLE[note?.tone] || NOTE_STYLE.info;
  const Icon = style.icon;
  // Not, bağlantı değişiminde (ve hemen yanındaki Wi-Fi/USB hattında) açılıp kapanır: yükseklik değişimi KAYDIRILMAZ, anında olur.
  // Bir animasyonlu yükseklik, panelin üst kenarını ve hat seçicisini de dikey kaydırırdı (yatay geçiş ile birlikte çapraz sürünür).
  return (
    <AnimatePresence initial={false}>
      {note && (
        <motion.p
          key={note.text}
          role={note.tone === 'error' ? 'alert' : 'status'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0 } }}
          transition={{ duration: 0.12 }}
          className="overflow-hidden"
        >
          <span className={cn('mt-1.5 flex items-start gap-1.5 rounded-2xl border px-3 py-2 text-[11px] leading-snug', style.cls, className)}>
            <Icon className={cn('mt-px size-3 shrink-0', style.iconCls)} />
            <span className="min-w-0 break-words">{note.text}</span>
          </span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}
