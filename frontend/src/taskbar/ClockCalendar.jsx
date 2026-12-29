// The clock's panel, one sheet: today on top as two tiles (the date grows into the calendar, the focus timer into its ring:
// TodayPages.jsx), and all the height that is left for the notifications.
//
//   bildirim merkezi  başlık (yeni sayısı · gizlilik · yenile · tümünü okundu say · temizle) → süzgeç çipleri (Tümü · Okunmamış ·
//                     uygulamalar) → zaman bölümleri (Son bir saat / Bugün / Dün / Daha eski) → uygulama yığınları
//   silme             geri alınabilir: kart hemen gizlenir, kalıcı silme 5 sn sonra (Geri al şeridi) — bkz. useUndoableDismiss
import React, { useCallback, useEffect, useMemo, useRef, useState, forwardRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCheck,
  Eye,
  EyeOff,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { cn } from '../lib/utils.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { useNotificationWindowRouting } from '../window/useNotificationWindowRouting.js';
import HelperNote from '../devices/HelperNote.jsx';
import NotificationCenterList from '../notifications/NotificationCenterList.jsx';
import NotificationToolbar from '../notifications/NotificationToolbar.jsx';
import UndoSnack from '../notifications/UndoSnack.jsx';
import { useUndoableDismiss } from '../notifications/useUndoableDismiss.js';
import { PANEL_HEIGHT } from '../notifications/listWindow.js';
import { appFacets, applyFilter, sortNewestFirst } from '../notifications/notificationModel.js';
import { toCardModel } from '../notifications/notificationVisuals.js';
import { openUrlOnPc } from '../links/pageLinks.js';
import { cardSpring } from '../ui/motion.js';
import { Kick } from '../ui/Kick.jsx';
import { Z_INDEX } from '../ui/zIndex.js';
import { t } from '../i18n/index.js';
import { MorphStage } from '../ui/Morph.jsx';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { CalendarPage, FocusPage, TodayTiles } from './TodayPages.jsx';

const NONE = [];

// Round, as in the tray panel. Each icon answers what its button did: the double tick ticks, the eye closes, the arrow turns once
// round, the bin tips (moving icons, not a filling background).
const HEADER_BUTTON = 'grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-90 cursor-pointer disabled:opacity-35 disabled:pointer-events-none';

export const ClockCalendar = forwardRef(function ClockCalendar({
  now,
  notifications = NONE,
  onDismiss,
  onClear,
  onRefresh,
  onRequestClose,
  focusMinutes = 35,
  onFocusMinutes,
  focusActive = false,
  focusClock = '35:00',
  onFocusToggle,
  ...motionProps
}, ref) {
  const storeNotifications = useNotificationStore((s) => s.notifications);
  const storeRemove = useNotificationStore((s) => s.removeNotification);
  const storeClearAll = useNotificationStore((s) => s.clearAll);
  const storeFetch = useNotificationStore((s) => s.fetchNotifications);
  const storeRefresh = useNotificationStore((s) => s.refreshNotifications);
  const storeMarkRead = useNotificationStore((s) => s.markRead);
  const privacy = useNotificationStore((s) => s.privacyMode);
  const storeTogglePrivacy = useNotificationStore((s) => s.togglePrivacyMode);
  const openWindowForNotification = useNotificationWindowRouting();

  useEffect(() => {
    storeFetch().catch(() => {});
  }, [storeFetch]);

  // The phone's notifications when there are any; the `notifications` prop only for callers that pass their own list.
  // Every card keeps its ORIGINAL item (model.raw): opening needs its android_key/id for the deep navigation.
  const source = storeNotifications && storeNotifications.length > 0
    ? storeNotifications
    : notifications || NONE;
  const allModels = useMemo(() => sortNewestFirst(source.map(toCardModel).filter(Boolean)), [source, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // One owner per action: the taskbar's handler when it passed one (it calls the store itself), else the store.
  const dismissOne = (id) => (onDismiss ? onDismiss(id) : storeRemove(id));
  const handleClearAll = () => (onClear ? onClear() : storeClearAll());

  // Silme geri alınabilir: kartlar hemen gizlenir, kalıcı silme gecikmeli yapılır. Her şey silinmişse tek "tümünü temizle" çağrısı.
  const everyIdRef = useRef([]);
  everyIdRef.current = allModels.map((m) => m.id);
  const commitDismiss = useCallback((ids) => {
    const gone = new Set(ids);
    if (everyIdRef.current.length > 0 && everyIdRef.current.every((id) => gone.has(id))) handleClearAll();
    else ids.forEach(dismissOne);
  }, [onDismiss, onClear]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoable = useUndoableDismiss(commitDismiss);

  const [filter, setFilter] = useState('all');
  const [appFilter, setAppFilter] = useState(null);
  const present = useMemo(() => allModels.filter((m) => !undoable.hidden.has(m.id)), [allModels, undoable.hidden]);
  const facets = useMemo(() => appFacets(present), [present]);
  const unreadCount = useMemo(() => present.filter((m) => m.unread).length, [present]);
  // Süzgeç, işaret ettiği şey kalmadıysa kendiliğinden düşer (son okunmamış okundu / uygulamanın son bildirimi gitti).
  const activeApp = facets.some((f) => f.key === appFilter) ? appFilter : null;
  const activeFilter = filter === 'unread' && unreadCount === 0 ? 'all' : filter;
  const models = useMemo(() => applyFilter(present, { filter: activeFilter, app: activeApp }), [present, activeFilter, activeApp]);
  const filtered = activeFilter !== 'all' || activeApp !== null;
  const resetFilter = () => {
    setFilter('all');
    setAppFilter(null);
  };

  const handleOpen = async (model) => {
    if (model.raw) {
      storeMarkRead([model.id]);
      onRequestClose?.();
      await openWindowForNotification(model.raw);
    } else if (model.pkg) {
      useWindowStore.getState().launchApp?.(model.pkg);
      onRequestClose?.();
    }
  };

  const handleMarkRead = (model) => {
    storeMarkRead([model.id]);
  };

  // The page the notification stands for opens in the computer's browser; the panel stays (the user may want the next one).
  const handleOpenOnPc = async (model) => {
    if (model.webUrl && (await openUrlOnPc(model.webUrl))) storeMarkRead([model.id]);
  };

  // How many times each header button was pressed: a new value plays its icon's move once.
  const [runs, setRuns] = useState({ read: 0, refresh: 0, clear: 0 });
  const ran = (key) => setRuns((now) => ({ ...now, [key]: now[key] + 1 }));

  const handleRefresh = () => {
    ran('refresh');
    storeRefresh();
    onRefresh?.();
  };

  const [page, setPage] = useState(null);         // null | 'calendar' | 'focus'
  const home = () => setPage(null);
  useEffect(() => (page ? pushEscapeHandler(() => setPage(null)) : undefined), [page]);
  const focus = { minutes: focusMinutes, onMinutes: onFocusMinutes, active: focusActive, clock: focusClock, onToggle: onFocusToggle };

  const reduced = motionProps.initial === false;
  const slide = reduced
    ? motionProps
    : {
        initial: { opacity: 0, x: 48, scale: 0.985 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: { opacity: 0, x: 48, scale: 0.985 },
      };

  return (
    <motion.section
      ref={ref} data-taskbar-panel="" {...slide}
      transition={
        reduced
          ? { duration: 0.12 }
          : { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 }
      }
      style={{ zIndex: Z_INDEX.flyout, height: PANEL_HEIGHT }}
      className="absolute bottom-[calc(100%+16px)] right-4 z-flyout w-[min(400px,calc(100vw-32px))] overflow-hidden rounded-2xl border border-taskbar-border text-notification-foreground shadow-2xl frost"
    >
      <MorphStage
        className="h-full"
        view={page}
        base={(
      <section className="notification-panel relative flex h-full flex-col overflow-hidden" aria-label={t('taskbar.bildirimler')}>
        <div className="shrink-0 px-3 pt-3"><TodayTiles now={now} focus={focus} onOpen={setPage} /></div>
        <header className="relative shrink-0 px-4 pb-1 pt-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-semibold leading-6 tracking-[-0.015em]">{t('taskbar.bildirimler')}</h3>
            <AnimatePresence mode="popLayout" initial={false}>
              {unreadCount > 0 && (
                <motion.span
                  key={unreadCount}
                  initial={{ y: -6, opacity: 0, scale: 0.8 }}
                  animate={{ y: 0, opacity: 1, scale: 1 }}
                  exit={{ y: 6, opacity: 0, scale: 0.8 }}
                  transition={cardSpring}
                  className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary-foreground"
                  aria-label={t('taskbar.count_bildirim_unreadcount_okunmamis', { count: present.length, unreadCount })}
                >
                  {t('notifications.yeni_sayisi', { count: unreadCount })}
                </motion.span>
              )}
            </AnimatePresence>
            <div className="ml-auto flex items-center">
              <button
                type="button"
                className={HEADER_BUTTON}
                onClick={() => { ran('read'); storeMarkRead(present.filter((m) => m.unread).map((m) => m.id)); }}
                disabled={unreadCount === 0}
                aria-label={t('notifications.tumunu_okundu_say')}
                data-tooltip={t('notifications.tumunu_okundu_say')}
              >
                <Kick on={runs.read}><CheckCheck className="size-4" /></Kick>
              </button>
              <button
                type="button"
                className={cn(HEADER_BUTTON, 'relative', privacy && 'text-primary-foreground hover:text-primary-foreground')}
                onClick={storeTogglePrivacy}
                aria-label={privacy ? t('taskbar.bildirim_gizliligini_kapat') : t('taskbar.bildirim_gizliligini_ac')}
                aria-pressed={privacy}
                data-tooltip={privacy ? t('taskbar.bildirim_gizliligini_kapat') : t('taskbar.bildirim_gizliligini_ac')}
              >
                <AnimatePresence initial={false}>
                  {privacy && <motion.span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={cardSpring} />}
                </AnimatePresence>
                <Kick on={privacy} className="relative">{privacy ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</Kick>
              </button>
              <button type="button" className={HEADER_BUTTON} onClick={handleRefresh} aria-label={t('taskbar.bildirimleri_yenile')} data-tooltip={t('taskbar.bildirimleri_yenile')} data-tooltip-align="end">
                <motion.span className="grid" initial={false} animate={{ rotate: runs.refresh * 360 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>
                  <RotateCw className="size-4" />
                </motion.span>
              </button>
              <button
                type="button"
                className={cn(HEADER_BUTTON, 'hover:text-destructive')}
                onClick={() => { ran('clear'); undoable.hide(models.map((m) => m.id)); }}
                disabled={models.length === 0}
                aria-label={filtered ? t('notifications.gorunenleri_temizle') : t('taskbar.tumunu_temizle')}
                data-tooltip={filtered ? t('notifications.gorunenleri_temizle') : t('taskbar.tumunu_temizle')}
                data-tooltip-align="end"
              >
                <motion.span key={runs.clear} className="grid" initial={runs.clear ? { rotate: -18, y: -2 } : false} animate={{ rotate: 0, y: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 12, mass: 0.6 }}>
                  <Trash2 className="size-4" />
                </motion.span>
              </button>
            </div>
          </div>
          <NotificationToolbar
            total={present.length}
            unread={unreadCount}
            filter={activeFilter}
            onFilter={setFilter}
            facets={facets}
            app={activeApp}
            onApp={setAppFilter}
          />
        </header>
        <HelperNote className="mx-3 mt-2" />

        {/* Geri al şeridi listenin son kartını örter: şerit açıkken alta pay ayrılır, kapanınca pay yumuşakça geri alınır */}
        <div className={cn('notification-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-2 pt-2.5 transition-[padding] duration-200', undoable.count > 0 ? 'pb-14' : 'pb-2')}>
          <NotificationCenterList
            models={models}
            now={now}
            filtered={filtered}
            onResetFilter={resetFilter}
            privacy={privacy}
            onOpen={handleOpen}
            onOpenOnPc={handleOpenOnPc}
            onDismiss={(model) => undoable.hide([model.id])}
            onDismissMany={(items) => undoable.hide(items.map((m) => m.id))}
            onMarkRead={handleMarkRead}
          />
        </div>

        <UndoSnack count={undoable.count} round={undoable.round} onUndo={undoable.undo} />
      </section>
        )}
      >
        {(name) => (name === 'calendar' ? <CalendarPage now={now} onBack={home} /> : <FocusPage focus={focus} onBack={home} />)}
      </MorphStage>
    </motion.section>
  );
});

export default ClockCalendar;
