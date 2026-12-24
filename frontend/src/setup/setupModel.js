// The words of the setup checks and the bug report they fill (backend app/device/setup_checks.py).
import { create } from 'zustand';
import { t } from '../i18n/index.js';

export const ISSUE_URL = 'https://github.com/Lordof21/OpenDex/issues/new';
export const SHOWN_KEY = 'opendex.setupShown';

/** The setup screen: `notices` are this phone's unread notes, `firstSession` = the first phone ever on this computer. */
export const useSetupStore = create(() => ({ open: false, notices: [], firstSession: false }));

export const checkTitle = (check) => t(`setup.${check.id}`);

/** What to do about a check that is not ok; '' for a healthy one. */
export function checkHint(check) {
  if (check.state === 'ok') return '';
  if (check.id === 'phone') {
    if (check.value === 'no permissions') return t('devices.hint_no_permission');
    return t(check.value === 'unauthorized' ? 'setup.phone_unauthorized' : check.value === 'offline' ? 'setup.phone_offline' : 'setup.phone_none');
  }
  return t(`setup.${check.id}_hint`);
}

/**
 * A GitHub bug report with the facts already in place. Only what the checks returned goes in (no serial, address or name);
 * it opens in the user's browser, who reads it before sending.
 */
export function issueUrl({ checks = [], report = {} } = {}) {
  const lines = checks.map((c) => `- ${c.id}: ${c.state}${c.value ? ` (${c.value})` : ''}`);
  const query = new URLSearchParams({
    template: 'bug_report.yml',
    version: report.version || '',
    system: report.system || '',
    phone: report.phone || '',
    what: `\n\n---\nOpenDeX checks:\n${lines.join('\n')}`,
  });
  if (report.link) query.set('link', report.link);
  return `${ISSUE_URL}?${query}`;
}
