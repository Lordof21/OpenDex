// The setup checks' words and the bug report they fill.
import { describe, expect, it } from 'vitest';
import { checkHint, issueUrl } from '../src/setup/setupModel.js';

describe('setup checks', () => {
  it('says what to do only about what is not ok', () => {
    expect(checkHint({ id: 'input', state: 'ok' })).toBe('');
    expect(checkHint({ id: 'input', state: 'fail' })).toContain('Güvenlik ayarları');
    expect(checkHint({ id: 'phone', state: 'fail', value: 'unauthorized' })).toContain('izin ver');
    expect(checkHint({ id: 'phone', state: 'fail', value: 'none' })).toContain('USB');
  });

  it('fills a bug report with the facts the checks returned, and nothing else', () => {
    const url = new URL(issueUrl({
      checks: [{ id: 'adb', state: 'ok', value: '35.0' }, { id: 'input', state: 'fail', value: null }],
      report: { version: '0.9.3', system: 'Windows 11', phone: 'Xiaomi X, Android 16', link: 'USB' },
    }));
    expect(url.origin + url.pathname).toBe('https://github.com/Lordof21/OpenDex/issues/new');
    expect(url.searchParams.get('template')).toBe('bug_report.yml');
    expect(url.searchParams.get('link')).toBe('USB');
    expect(url.searchParams.get('what')).toContain('- adb: ok (35.0)\n- input: fail');
  });
});
