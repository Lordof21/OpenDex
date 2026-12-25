// Which phone notifications may come up on this computer (Settings › Notifications). Pure: the rule, and how the user changes it.
// The rule is only about the computer's own notifications; what OpenDeX shows inside its window is not touched.

export const LEVELS = ['all', 'important', 'off'];
export const DEFAULT_LEVEL = 'important';

/** Someone wants an answer, or the user is waiting for it: messages, calls, alarms and one-time codes. A muted chat is not. */
export const isImportant = (item) =>
  item.kind === 'call' || item.kind === 'alarm' || Boolean(item.otp)
  || (!item.silent && (item.category === 'msg' || item.category === 'call' || Boolean(item.can_reply)));

/** What holds for the app: the user's own choice for it, else the general one. */
export const levelOf = (settings, pkg) =>
  settings?.windows_notifications_apps?.[pkg] ?? settings?.windows_notifications_level ?? DEFAULT_LEVEL;

export function isAllowed(settings, item) {
  const level = levelOf(settings, item.package);
  return level === 'all' || (level === 'important' && isImportant(item));
}

/** The settings patch for one app; `level` null: it follows the general choice again. */
export function choiceFor(settings, pkg, level) {
  const apps = { ...settings?.windows_notifications_apps };
  if (level === null) delete apps[pkg];
  else apps[pkg] = level;
  return { windows_notifications_apps: apps };
}
