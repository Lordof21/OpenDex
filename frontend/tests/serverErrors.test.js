// The backend's coded errors reach the user in their own language; every code the backend can send has a text.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import i18n, { serverError } from '../src/i18n/index.js';
import { ApiError } from '../src/lib/api.js';
import english from '../src/locales/en.json';
import source from '../src/locales/tr.json';

const backend = path.join(__dirname, '..', '..', 'backend', 'app');
const pythonFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  if (e.isDirectory()) return pythonFiles(full);
  return e.name.endsWith('.py') ? [fs.readFileSync(full, 'utf8')] : [];
});

describe('server errors', () => {
  afterAll(() => i18n.changeLanguage('tr'));

  it('every code the backend sends has a text', () => {
    const code = [...pythonFiles(backend)].join('\n');
    const table = code.slice(code.indexOf('ERROR_TABLE: dict'), code.indexOf('class FsError'));
    const found = new Set([
      ...[...code.matchAll(/ApiProblem\(\d+, "([a-z_]+)"/g)].map((m) => m[1]),
      ...[...code.matchAll(/\(\d{3}, "([a-z_]+)", ["f]/g)].map((m) => m[1]),     // refusal tables
      ...[...code.matchAll(/\("([a-z_]+)", "[^"]*\."\),/g)].map((m) => m[1]),    // refresh refusals
      ...[...code.matchAll(/code = "(adb_[a-z_]+)"/g)].map((m) => m[1]),
      ...[...table.matchAll(/^\s*"([a-z_]+)":\s+\(\d{3}/gm)].map((m) => m[1]),
    ]);
    expect(found.size).toBeGreaterThan(55);
    expect([...found].filter((c) => !(`errors.${c}` in source))).toEqual([]);
  });

  it('a Turkish UI keeps the backend sentence; another language words the code; an unknown code keeps the sentence', async () => {
    const make = () => new ApiError(409, 'Cihaz bağlı değil.', { code: 'no_device' });
    expect(serverError('no_device')).toBeNull();
    expect(make().message).toBe('Cihaz bağlı değil.');
    i18n.addResourceBundle('en', 'translation', english, true, true);
    await i18n.changeLanguage('en');
    expect(make()).toMatchObject({ message: 'No device is connected.', detail: 'No device is connected.', code: 'no_device' });
    expect(new ApiError(502, 'x', { code: 'connect_failed', reason: 'timed out' }).message).toBe('Connection failed: timed out');
    expect(new ApiError(409, 'sunucu cümlesi', { code: 'brand_new_code' }).message).toBe('sunucu cümlesi');
  });
});
