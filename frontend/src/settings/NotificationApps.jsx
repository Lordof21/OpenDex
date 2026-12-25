// Settings › Notifications: which apps of the phone may come up as notifications of this computer. The loud ones first, each with
// what it sends in a week; one choice above for every app that has none of its own.
import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { BellRing, RotateCcw, Search } from 'lucide-react';
import AppIcon from '../ui/AppIcon.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import Button from '../ui/Button.jsx';
import { appTitleFor, fetchAppList } from '../desktop/appRegistry.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { cn } from '../lib/utils.js';
import { useTally } from '../winToasts/appTally.js';
import { choiceFor, levelOf } from '../winToasts/toastRules.js';
import { ChoiceGroup, SETTINGS_CARD, useSettingsUi } from './controls.jsx';
import { NOTIFICATION_LEVEL_OPTIONS, fold, settingItem } from './settingsModel.js';
import { activeLocale, t } from '../i18n/index.js';

const SHOWN = 8;
const isOurs = (pkg) => pkg.startsWith('com.opendex.') || pkg === 'com.android.internal.mirror';

const SHORT = NOTIFICATION_LEVEL_OPTIONS.map(({ value, short }) => ({ value, label: short }));

/** The apps to offer, the loudest first. Without a search only those that matter: that send something, or that have a choice. */
export function rowsFor({ counts, chosen, present, installed, query }) {
  const known = new Map(installed.map((app) => [app.package, app.display_name]));
  const wanted = fold(query);
  const packages = new Set([...Object.keys(counts), ...Object.keys(chosen), ...present.keys(), ...(wanted ? known.keys() : [])]);
  return [...packages]
    .filter((pkg) => !isOurs(pkg))
    .map((pkg) => ({ pkg, name: known.get(pkg) || appTitleFor(pkg, present.get(pkg)), count: counts[pkg] ?? 0 }))
    .filter(({ name }) => !wanted || fold(name).includes(wanted))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, activeLocale()));
}

function AppRow({ pkg, name, count, level, isOwn, onChoose }) {
  const reduce = useReducedMotion();
  return (
    <motion.li
      layout={reduce ? false : 'position'}
      transition={{ type: 'spring', stiffness: 420, damping: 40, mass: 0.8 }}
      className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5"
    >
      <span className={cn('transition-opacity duration-200', level === 'off' && 'opacity-40')}><AppIcon pkg={pkg} displayName={name} size={32} /></span>
      <span className="min-w-[120px] flex-1">
        <span className={cn('block truncate text-[12.5px] font-semibold leading-[17px] transition-colors', level === 'off' ? 'text-muted-foreground' : 'text-foreground')}>{name}</span>
        <span className="block truncate text-[11px] leading-[15px] tabular-nums text-muted-foreground">
          {[count > 0 && t('notify_apps.week', { count }), !isOwn && t('notify_apps.follows')].filter(Boolean).join(' · ') || t('notify_apps.none_yet')}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <span className={cn('transition-opacity', isOwn ? 'opacity-100' : 'pointer-events-none opacity-0')}>
          <IconButton size="sm" label={t('notify_apps.reset', { app: name })} tabIndex={isOwn ? 0 : -1} aria-hidden={!isOwn} onClick={() => onChoose(null)}>
            <RotateCcw />
          </IconButton>
        </span>
        {/* An app that follows the general choice shows it, paler than one of its own. */}
        <SegmentedControl size="md" label={t('notify_apps.level_of', { app: name })} options={SHORT} value={level} onChange={onChoose}
          className={cn('bg-muted transition-opacity', !isOwn && 'opacity-60 hover:opacity-100 focus-within:opacity-100')} />
      </span>
    </motion.li>
  );
}

export default function NotificationApps({ live, actions }) {
  const { flashId } = useSettingsUi();
  const counts = useTally();
  const notifications = useNotificationStore((s) => s.notifications);
  const [installed, setInstalled] = useState([]);
  const [query, setQuery] = useState('');
  const [isWhole, setWhole] = useState(false);
  useEffect(() => {
    let gone = false;
    fetchAppList().then((apps) => { if (!gone) setInstalled(apps); }).catch(() => {});   // without a phone there are still those that have sent something
    return () => { gone = true; };
  }, []);

  const chosen = live?.windows_notifications_apps ?? {};
  const rows = useMemo(() => {
    const present = new Map(notifications.filter((n) => n.package && n.category !== 'media' && n.category !== 'sys').map((n) => [n.package, n.app_name]));
    return rowsFor({ counts, chosen, present, installed, query });
  }, [counts, chosen, notifications, installed, query]);
  const shown = isWhole ? rows : rows.slice(0, SHOWN);
  const { title, description } = settingItem('windowsNotificationsApps');

  return (
    <>
      <ChoiceGroup item="windowsNotificationsLevel" icon={BellRing} options={NOTIFICATION_LEVEL_OPTIONS} columns={3}
        value={levelOf(live, null)} onChange={(level) => actions.save({ windows_notifications_level: level })} />
      <section data-setting-id="windowsNotificationsApps" aria-label={title}
        className={cn(SETTINGS_CARD, 'overflow-hidden transition-colors', flashId === 'windowsNotificationsApps' && 'settings-flash')}>
        <header className="flex flex-wrap items-center gap-3 px-3.5 pb-2.5 pt-3.5">
          <div className="min-w-[180px] flex-1">
            <h3 className="text-[12.5px] font-semibold leading-[17px] text-foreground">{title}</h3>
            <p className="mt-0.5 text-[11.5px] leading-[16px] text-muted-foreground">{description}</p>
          </div>
          <label className="relative flex w-full items-center sm:w-[200px]">
            <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('notify_apps.search')}
              aria-label={t('notify_apps.search')} autoComplete="off" spellCheck={false}
              className="h-9 w-full rounded-full border border-transparent bg-muted pl-8 pr-3 text-[12px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-border focus:bg-background focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
        </header>
        {rows.length > 0 ? (
          <ul className="divide-y divide-border/60 border-t border-border/60">
            {shown.map((row) => (
              <AppRow key={row.pkg} {...row} level={levelOf(live, row.pkg)} isOwn={Boolean(chosen[row.pkg])}
                onChoose={(level) => actions.save(choiceFor(live, row.pkg, level))} />
            ))}
          </ul>
        ) : (
          <p className="border-t border-border/60 px-3.5 py-5 text-center text-[11.5px] leading-[16px] text-muted-foreground" role="status">
            {query ? t('settings.trim_icin_sonuc_yok', { trim: query.trim() }) : t('notify_apps.empty')}
          </p>
        )}
        {rows.length > SHOWN && (
          <div className="border-t border-border/60 p-2">
            <Button variant="ghost" size="sm" className="w-full" aria-expanded={isWhole} onClick={() => setWhole((now) => !now)}>
              {isWhole ? t('notify_apps.less') : t('notify_apps.more', { count: rows.length })}
            </Button>
          </div>
        )}
      </section>
    </>
  );
}
