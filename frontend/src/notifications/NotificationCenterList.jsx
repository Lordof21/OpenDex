// Bildirim merkezinin listesi, telefonun bildirim gölgesi gibi. Bir uygulamanın bildirimleri TEK bir karttır: solda uygulamanın
// yuvarlak ikonu bir kez, mesajlar sağdaki sütunda (kart kart dizilmez).
//
//   tek bildirim  kalın başlık · saat, altında tek satır metin; uzunsa sağda gri hap ok
//   grup kapalı   "Uygulama · saat" + sayılı hap (2 ⌄); altında mesajlar (en yeni 5'e kadar) TEK SATIR: kalın başlık ve yanında metnin başı
//   grup açılır   hap ⌃ olur; her mesajın metni başlığın yanından KAYARAK kendi satırına iner (aynı yazı: aşağı-sola süzülür,
//                 eni tüm satıra açılır), mesajın hap oku eni sıfırdan açılarak gelir; saklı mesajlar akarak katılır.
//   mesaj açılır  YALNIZ o mesaj: başlığı tamamına, metni tamamına KAYARAK açılır (yazı hep tam dizilidir, yalnız onu gösteren
//                 pencerenin yüksekliği akar: ezilmez, yeniden dizilmez); öteki mesajlar olduğu gibi kalır
//   kapanır       tersi; yeni gelen mesaj kartın en üstüne akarak katılır
// Merkezde FLIP (`layout`) yoktur: yalnız yükseklik + opacity, hepsi aynı süzülen yayla (notificationMotion.GLIDE).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { BellRing, ChevronDown, ListFilter, X } from 'lucide-react';
import { cardSpring, centerCardVariants } from '../ui/motion.js';
import AppIcon from '../ui/AppIcon.jsx';
import NotificationActionButtons from './NotificationActionButtons.jsx';
import Reply from './ReplyBox.jsx';
import { cn } from '../lib/utils.js';
import { bucketModels } from './notificationModel.js';
import { GLIDE, heightPresence } from './notificationMotion.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { isWriting } from '../state/replyDrafts.js';
import { t } from '../i18n/index.js';

/** Kapalı grupta görünen mesaj sayısı. */
export const PEEK_MESSAGES = 5;
const TITLE_PX = 18;                // başlık satırı (text-[13px] leading-[18px])
const BODY_PX = 16;                 // gövde satırı (text-[12.5px] leading-4)
const DISMISS_OFFSET = 96;
const DISMISS_VELOCITY = 520;

function groupByApp(models) {
  const order = [];
  const map = new Map();
  for (const m of models) {
    const key = m.pkg || m.appName;
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key).push(m);
  }
  return order.map((key) => ({ key, items: map.get(key) }));
}

function toggle(set, id) {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Listeye giren/çıkan her öğenin kabı: yükseklik akışla açılır/kapanır; 8 px aralık da onunla birlikte. */
const Slot = React.forwardRef(function Slot({ children }, ref) {
  return (
    <motion.div ref={ref} {...heightPresence}>
      <div className="pb-2">{children}</div>
    </motion.div>
  );
});

const BUCKET_LABEL = {
  recent: () => t('notifications.son_bir_saat'),
  today: () => t('taskbar.bugun'),
  yesterday: () => t('taskbar.dun'),
  earlier: () => t('notifications.daha_eski'),
};

/** Zaman bölümünün başlığı: etiket + ince çizgi + sayı. Yalnız birden çok bölüm varken gösterilir. */
function SectionHeader({ bucket, count }) {
  return (
    <div className="flex h-6 items-center gap-2 px-1 pb-1">
      <span className="text-[11.5px] font-semibold text-muted-foreground">{BUCKET_LABEL[bucket]()}</span>
      <span className="h-px flex-1 bg-border/70" aria-hidden="true" />
      <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold leading-4 tabular-nums text-muted-foreground">{count}</span>
    </div>
  );
}

// Ok tuşlarıyla mesajlar arasında gezinme: ↑/↓ önceki/sonraki mesaj (Enter açar, Delete kapatır — satırın kendi sözleşmesi).
function onListKeyDown(event) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = [...event.currentTarget.querySelectorAll('[data-notif-card]')];
  const at = rows.indexOf(document.activeElement);
  if (at === -1 && event.target !== event.currentTarget) return;
  event.preventDefault();
  const next = event.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0);
  const row = rows[at === -1 ? 0 : next];
  row?.focus();
  row?.scrollIntoView?.({ block: 'nearest' });
}

/** While an answer is being written the list keeps its order, so the card stays under the hand; what arrives joins afterwards. */
function useCalm(models) {
  const writing = useNotificationStore((s) => Object.values(s.drafts).some(isWriting));
  const order = useRef([]);
  return useMemo(() => {
    if (!writing) {
      order.current = models.map((model) => model.id);
      return models;
    }
    const byId = new Map(models.map((model) => [model.id, model]));
    return order.current.map((id) => byId.get(id)).filter(Boolean);
  }, [models, writing]);
}

export default function NotificationCenterList({ models: arriving, now, filtered = false, onResetFilter, privacy, onOpen, onOpenOnPc, onDismiss, onDismissMany, onMarkRead }) {
  const models = useCalm(arriving);
  const sections = useMemo(() => bucketModels(models, now ? now.getTime() : Date.now()), [models, now]);
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [openTexts, setOpenTexts] = useState(() => new Set());   // messages unfolded one by one

  if (models.length === 0) return <EmptyState filtered={filtered} onResetFilter={onResetFilter} />;

  const showHeaders = sections.length > 1;
  let order = 0;
  return (
    <div className="-mb-2 flex flex-col" onKeyDown={onListKeyDown}>
      <AnimatePresence initial={false}>
        {sections.map(({ bucket, models: inBucket }) => (
          <Slot key={`bucket:${bucket}`}>
            {showHeaders && <SectionHeader bucket={bucket} count={inBucket.length} />}
            <AnimatePresence initial={false}>
              {groupByApp(inBucket).map(({ key, items }) => {
                const groupId = `${bucket}:${key}`;
                return (
                  <Slot key={`group:${groupId}`}>
                    <GroupCard
                      items={items}
                      order={order++}
                      open={openGroups.has(groupId)}
                      onToggle={() => setOpenGroups((s) => toggle(s, groupId))}
                      openTexts={openTexts}
                      onToggleText={(id) => setOpenTexts((s) => toggle(s, id))}
                      privacy={privacy}
                      onOpen={onOpen}
                      onOpenOnPc={onOpenOnPc}
                      onDismiss={onDismiss}
                      onDismissMany={onDismissMany}
                      onMarkRead={onMarkRead}
                    />
                  </Slot>
                );
              })}
            </AnimatePresence>
          </Slot>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Whether unfolding a message shows more than its closed line does (a long text, a list, a long title). */
const saysMore = (model) => Boolean(model.bigText || model.lines.length > 1 || (model.text && model.text.length > 42) || (model.title && model.title.length > 34));

/** The grey pill of a phone's notification: a chevron, with the count while a group is closed. */
function Pill({ open, count, label, onClick }) {
  const reduce = useReducedMotion();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-expanded={open}
      aria-label={label}
      className="flex h-6 min-w-9 shrink-0 items-center justify-center gap-0.5 rounded-full bg-muted px-2 text-[11px] font-semibold tabular-nums text-foreground outline-none transition-[background-color,transform] duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:scale-90"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {count != null && (
          <motion.span key="count" initial={{ opacity: 0, x: 4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 4 }} transition={{ duration: 0.18 }}>
            {count}
          </motion.span>
        )}
      </AnimatePresence>
      <motion.span animate={{ rotate: open ? 180 : 0 }} transition={reduce ? { duration: 0 } : GLIDE} className="grid place-items-center">
        <ChevronDown className="size-3.5" strokeWidth={2.2} />
      </motion.span>
    </button>
  );
}

/**
 * One app's notifications as ONE card: the round icon on the left, the messages in the column beside it. A group's pill brings
 * every message down to its own line (and the hidden ones in); each message then unfolds on its own. Swiping the card away
 * (or its ✕) clears all of them; each message keeps its own open / mark read / dismiss.
 */
function GroupCard({ items, order, open, onToggle, openTexts, onToggleText, privacy, onOpen, onOpenOnPc, onDismiss, onDismissMany, onMarkRead }) {
  const reduce = useReducedMotion();
  const first = items[0];
  const multi = items.length > 1;
  const expanded = multi && open;
  const shown = expanded ? items : items.slice(0, multi ? PEEK_MESSAGES : 1);
  const x = useMotionValue(0);
  const dragOpacity = useTransform(x, [0, DISMISS_OFFSET * 1.6], [1, 0.15]);
  const dragged = useRef(false);

  return (
    <motion.section
      variants={centerCardVariants}
      initial={reduce ? false : 'hidden'}
      animate="visible"
      exit="exit"
      custom={order}
      aria-label={multi ? t('notifications.appname_count_bildirim', { appName: first.appName, count: items.length }) : undefined}
      className="relative"
    >
      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.06, right: 0.9 }}
        onDragStart={() => { dragged.current = true; }}
        onDragEnd={(_, info) => {
          if (info.offset.x > DISMISS_OFFSET || info.velocity.x > DISMISS_VELOCITY) onDismissMany?.(items);
          setTimeout(() => { dragged.current = false; }, 0);
        }}
        style={{ x, opacity: dragOpacity }}
        className="notif-card notif-card--center group/card relative flex gap-3 overflow-hidden rounded-2xl py-3 pl-3 pr-2.5 text-foreground"
      >
        {/* The app, once. */}
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted">
          <AppIcon pkg={first.pkg} displayName={first.appName} size={36} className="rounded-full" />
        </span>

        <div className="min-w-0 flex-1">
          {multi && (
            <div className="flex h-6 items-center gap-1.5">
              <span className="min-w-0 truncate text-[12px] text-muted-foreground">
                {first.appName}
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">{first.time}</span>
              </span>
              <span className="ml-auto flex items-center gap-1">
                <GroupClear appName={first.appName} onClick={() => onDismissMany?.(items)} />
                <Pill
                  open={expanded}
                  count={expanded ? null : items.length}
                  label={expanded ? t('notifications.grubu_daralt') : t('notifications.grubu_genislet')}
                  onClick={onToggle}
                />
              </span>
            </div>
          )}

          <div className="flex flex-col gap-0.5">
            <AnimatePresence initial={false}>
              {shown.map((model) => (
                <motion.div key={model.id} {...heightPresence}>
                  <Message
                    model={model}
                    // A closed group reads each message on one line; open (or alone) it gets its own text line.
                    compact={multi && !expanded}
                    unfolded={openTexts.has(model.id)}
                    canUnfold={saysMore(model)}
                    onToggleText={() => onToggleText(model.id)}
                    privacy={privacy}
                    onOpen={(m) => { if (!dragged.current) onOpen?.(m); }}
                    onOpenOnPc={onOpenOnPc}
                    onDismiss={onDismiss}
                    onMarkRead={onMarkRead}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </motion.section>
  );
}

function GroupClear({ appName, onClick }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={t('notifications.appname_bildirimlerinin_tumunu_temizle', { appName })}
      title={t('notifications.grubu_temizle')}
      className="grid size-6 place-items-center rounded-full text-muted-foreground opacity-0 outline-none transition-[opacity,background-color,color] duration-150 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/card:opacity-100"
    >
      <X className="size-3.5" strokeWidth={2.2} />
    </button>
  );
}

/** The widths a message's text needs to sit beside its title (closed group) or under it: the row, the title, the time. */
function useWidths() {
  const row = useRef(null);
  const title = useRef(null);
  const time = useRef(null);
  const [widths, setWidths] = useState(null);
  useLayoutEffect(() => {
    const read = () => {
      if (!row.current) return;
      const next = { row: row.current.offsetWidth, title: title.current?.offsetWidth ?? 0, time: time.current?.offsetWidth ?? 0 };
      setWidths((now) => (now && now.row === next.row && now.title === next.title && now.time === next.time ? now : next));
    };
    read();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null;
    [row, title, time].forEach((ref) => ref.current && observer?.observe(ref.current));
    return () => observer?.disconnect();
  }, []);
  return { row, title, time, widths };
}

const GAP_PX = 6;                    // between the title, the text beside it and the time
const BESIDE_MIN_PX = 48;            // less room than this beside a (long) title: the text folds away under it instead
const BESIDE_TITLE_PX = -(TITLE_PX - 1);   // the text line drawn up onto the title line, their middles level
const PILL_PX = 42;                  // a message's own pill (min-w-9) and the air before it
const QUICK = { type: 'spring', stiffness: 900, damping: 56, mass: 0.9 };   // gets out of the title's way before the rest follows
const PEEK_LINES = 2;                // a message's text under its title, closed: two lines (a word or two over needs no opening)

/**
 * One message: its title and time on one line, its text under it. In a closed group (`compact`) the SAME text sits beside the
 * title; opening the group glides it down to its own line and widens it to the whole line (one element moving, nothing fades
 * out and in). Title and text are laid out at the width they END with from the first frame, and what glides is only the window
 * over them: laid out at the width of the moment they wrapped anew half-way, and the card grew a second time. `unfolded`: the whole title and the whole text. Pressing it opens where it points; on hover the time gives way
 * to "read" and "dismiss". Enter opens, Delete dismisses.
 */
function Message({ model, compact, unfolded, canUnfold, onToggleText, privacy, onOpen, onOpenOnPc, onDismiss, onMarkRead }) {
  const reduce = useReducedMotion();
  const label = [model.appName, privacy ? t('common.gizli_bildirim') : model.title, model.time].filter(Boolean).join(', ');
  const title = privacy ? t('notifications.gizli_bildirim') : model.title || model.appName;
  const body = privacy ? t('notifications.icerik_gizli_gostermek_icin_gizliligi') : model.bigText || model.text || t('notifications.acmak_icin_dokunun');
  const open = unfolded && !compact;
  const { row, title: titleBox, time: timeBox, widths } = useWidths();
  // The first measured place is taken at once (a card does not perform on its first paint); every later change glides.
  const settled = useRef(false);
  useEffect(() => { if (widths) settled.current = true; }, [widths]);
  const still = reduce || !settled.current;
  // Where the text is: beside the title (pushed right by it, up onto its line, as wide as is left before the time) or under it.
  // A title too long to leave room beside it: the text does not travel there to vanish; it stays on its line and folds away
  // under the title like a sheet (and unfolds the same way back).
  const room = widths ? widths.row - widths.title - widths.time - 2 * GAP_PX : 0;
  const beside = compact && room >= BESIDE_MIN_PX;
  const folded = compact && !beside;
  // Whether opening shows anything more is MEASURED (not guessed from the length): a title over one line, a text over two.
  const [titleSize, setTitleSize] = useState(null);
  const [bodySize, setBodySize] = useState(null);
  const measuredMore = titleSize?.full > 0 && bodySize?.full > 0
    ? titleSize.full > TITLE_PX + 1 || titleSize.wide || bodySize.full > PEEK_LINES * BODY_PX + 1 || (!model.bigText && model.lines.length > 1)
    : null;
  const more = !privacy && (measuredMore ?? canUnfold);
  // The widths of the end, pill included (0: nothing is laid out yet).
  const pillPx = more ? PILL_PX : 0;
  const bodyWidth = widths?.row ? widths.row - pillPx : undefined;
  const titleWidth = widths?.row ? widths.row - widths.time - (compact ? 0 : pillPx) : undefined;
  const place = beside
    ? { marginTop: BESIDE_TITLE_PX, x: widths.title + GAP_PX, width: room }
    : { marginTop: 0, x: 0, width: bodyWidth ?? 0 };
  // Down first, then along; and back along first, then up: the text does not cross the title's words.
  const glide = beside ? { ...GLIDE, x: QUICK, width: QUICK } : { ...GLIDE, marginTop: QUICK };
  return (
    <div
      role="button"
      tabIndex={0}
      data-notif-card=""
      aria-label={t('notifications.label_acmak_icin_dokunun', { label })}
      onClick={() => onOpen?.(model)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen?.(model);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          onDismiss?.(model);
        }
      }}
      className="group/row relative -mx-1.5 cursor-pointer rounded-xl px-1.5 py-1 outline-none transition-colors duration-150 hover:bg-accent/30 focus-visible:bg-accent/30"
    >
      <div ref={row} className="flex items-start">
        <div className="min-w-0 flex-1">
          {/* Title line: the title (whole when unfolded), then the time at the end. */}
          <div className="flex min-w-0 items-start">
            <div ref={titleBox} className="min-w-0 shrink">
              <Unfold lines={open ? 4 : 1} line={TITLE_PX} onMeasure={setTitleSize}>
                <h4 style={{ maxWidth: titleWidth }} className={cn('w-max text-[13px] font-semibold leading-[18px]', privacy && 'select-none blur-[4px]')}>{title}</h4>
              </Unfold>
            </div>
            <span className="min-w-0 flex-1" />
            <span ref={timeBox} className="shrink-0 pl-1.5">
              <Time model={model} privacy={privacy} onOpenOnPc={onOpenOnPc} onDismiss={onDismiss} onMarkRead={onMarkRead} />
            </span>
          </div>
          {/* The text: one element, beside the title or under it. Before the first measure it waits under the title. */}
          <motion.div
            initial={false}
            animate={widths ? place : { marginTop: 0 }}
            transition={still ? { duration: 0 } : glide}
            className="relative"
          >
            <Unfold lines={open ? 10 : folded ? 0 : beside ? 1 : PEEK_LINES} line={BODY_PX} width={bodyWidth} instant={still} onMeasure={setBodySize}>
              <p className={cn('w-fit whitespace-pre-line text-[12.5px] leading-4 text-muted-foreground', privacy && 'select-none blur-[5px]')}>{body}</p>
              {open && !privacy && !model.bigText && model.lines.length > 1 && (
                <ul className="mt-1 space-y-0.5 border-l-2 border-border pl-2 text-[12px] leading-4 text-muted-foreground">
                  {model.lines.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              )}
            </Unfold>
          </motion.div>
        </div>
        {/* This message only (a lone notification has its pill here too). It comes in by widening from nothing, so the time
            beside it slides over instead of jumping. Taller than the title line, it must not make the row taller: coming and going
            it would push the row by those pixels at once, before and after everything else has glided. */}
        <AnimatePresence initial={false}>
          {!compact && (more || open) && (
            <motion.div
              key="pill"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 'auto', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={reduce ? { duration: 0 } : GLIDE}
              className="-mb-[5px] -mt-[3px] flex h-6 shrink-0 justify-end overflow-hidden"
            >
              <span className="pl-1.5">
                <Pill
                  open={open}
                  label={open ? t('notifications.metni_daralt') : t('notifications.metnin_tamamini_goster')}
                  onClick={onToggleText}
                />
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence initial={false}>
        {!compact && (
          <motion.div
            key="reply"
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
            transition={reduce ? { duration: 0 } : GLIDE}
          >
            <Reply model={model} privacy={privacy} onOpen={onOpen} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** "· 5m", which gives way to "read" and "dismiss" while the pointer (or the keyboard) is on the message. */
function Time({ model, privacy, onOpenOnPc, onDismiss, onMarkRead }) {
  return (
    <span className="relative flex h-[18px] shrink-0 items-center">
      <span className="text-[11px] font-medium leading-[18px] tabular-nums text-muted-foreground transition-all duration-200 group-hover/row:translate-x-1 group-hover/row:opacity-0 group-focus-visible/row:opacity-0 group-has-[:focus-visible]/row:opacity-0">
        {model.unread && <span className="mr-1 inline-block size-1.5 rounded-full bg-notification-accent align-middle" aria-label={t('notifications.okunmadi')} />}
        {model.time}
      </span>
      <span className="absolute right-0 flex translate-x-1 items-center gap-0.5 opacity-0 transition-all duration-200 group-hover/row:translate-x-0 group-hover/row:opacity-100 group-focus-visible/row:translate-x-0 group-focus-visible/row:opacity-100 group-has-[:focus-visible]/row:translate-x-0 group-has-[:focus-visible]/row:opacity-100">
        <NotificationActionButtons
          model={model}
          look="row"
          privacy={privacy}
          onOpenOnPc={onOpenOnPc}
          onMarkRead={onMarkRead}
          onDismiss={onDismiss}
        />
      </span>
    </span>
  );
}

/**
 * Text that is always laid out in full, seen through a window whose height GLIDES between `lines` lines (of `line` px) and the
 * whole of it: it opens downwards like a sheet and closes back, nothing is re-wrapped or squeezed. While cut, its end fades:
 * a single line at its right end (a bottom fade would grey the whole line), several lines at the bottom. `width`: the text is
 * laid out this wide however wide the window is just now.
 */
function Unfold({ lines, line, width, instant = false, onMeasure, className, children }) {
  const reduce = useReducedMotion() || instant;
  const outer = useRef(null);
  const inner = useRef(null);
  const [size, setSize] = useState(null);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return undefined;
    const measure = () => {
      const text = el.firstElementChild;
      const wide = Math.max(text?.offsetWidth ?? 0, text?.scrollWidth ?? 0);
      const next = { full: el.offsetHeight, wide: wide > (outer.current?.clientWidth ?? Infinity) + 1 };
      setSize((now) => (now && now.full === next.full && now.wide === next.wide ? now : next));
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    if (outer.current) observer?.observe(outer.current);
    return () => observer?.disconnect();
  }, []);
  useEffect(() => { if (size) onMeasure?.(size); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps -- report changes only
  const cap = lines * line;
  const full = size?.full;
  // Before the first measure (and in a test DOM, which lays nothing out) the window is the closed height.
  const height = full ? Math.min(full, cap) : cap;
  const cut = !full || full > cap || (lines <= 1 && Boolean(size?.wide));
  const fade = lines <= 1
    ? 'linear-gradient(to right, #000 calc(100% - 28px), transparent)'
    : 'linear-gradient(to bottom, #000 calc(100% - 12px), transparent)';
  return (
    <motion.div
      ref={outer}
      data-text-state={cut ? 'clamped' : 'full'}
      // Folded away entirely: nothing of it is on screen, so nothing of it is read out either.
      aria-hidden={lines === 0 || undefined}
      className={cn('overflow-hidden', className)}
      initial={false}
      animate={{ height }}
      transition={reduce ? { duration: 0 } : GLIDE}
      style={cut && full ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
    >
      <div ref={inner} style={{ width }}>{children}</div>
    </motion.div>
  );
}

function EmptyState({ filtered, onResetFilter }) {
  const Icon = filtered ? ListFilter : BellRing;
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={cardSpring}
      className="grid h-full min-h-40 place-items-center text-center"
    >
      <div>
        <motion.span
          initial={{ scale: 0.6, rotate: -18 }}
          animate={{ scale: 1, rotate: [0, -12, 10, -6, 0] }}
          transition={{ scale: cardSpring, rotate: { duration: 0.9, delay: 0.15, ease: 'easeInOut' } }}
          className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-muted text-foreground"
        >
          <Icon className="size-5" />
        </motion.span>
        <p className="text-[14px] font-semibold text-foreground">
          {filtered ? t('notifications.bu_filtrede_bildirim_yok') : t('notifications.her_sey_guncel')}
        </p>
        {filtered ? (
          <button
            type="button"
            onClick={onResetFilter}
            className="mt-2.5 h-8 cursor-pointer rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring active:scale-95"
          >
            {t('notifications.filtreyi_temizle')}
          </button>
        ) : (
          <p className="mt-1 text-[12px] text-muted-foreground">{t('notifications.yeni_bildirim_yok_gelenler_burada')}</p>
        )}
      </div>
    </motion.div>
  );
}
