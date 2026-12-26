// The copied report goes into public bug reports: it holds the path of the log file, and with it the account name.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn((path) => Promise.resolve(path.includes('log-level') ? { trace: [], log_file: 'C:\\Users\\Ayse Yilmaz\\AppData\\Local\\OpenDeX\\logs\\opendex.log' } : { lines: [] })) },
}));

import { buildDiagnosticsReport } from '../src/lib/diagnosticsReport.js';

describe('tanılama raporu', () => {
  it('names the log file without the account name', async () => {
    const report = await buildDiagnosticsReport();
    expect(report).not.toContain('Ayse');
    expect(report).toContain('AppData\\Local\\OpenDeX\\logs\\opendex.log');
  });
});
