// Two promises about the source itself: no Turkish sentence reaches the screen past t(), and nothing is written smaller than 11 px
// except the counts and figures listed here.
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../src');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) return d.name === 'locales' ? [] : files(p);
  return /\.jsx?$/.test(d.name) && !/\.test\./.test(d.name) ? [p] : [];
});
const rel = (file) => path.relative(SRC, file).replace(/\\/g, '/');

// Not shown to anyone: words that are searched for or parsed, key names on a Turkish keyboard, log lines, a language's own name.
const NOT_TEXT = {
  'desktop/Desktop/layout.js': /test: \(/, 'desktop/notifications/timeUtils.js': /t\.includes|t ===/, 'keymapper/editor/KeyPicker.jsx': /^\s*\['/,
  'settings/settingsModel.js': /keywords:|^\s+('|t\('footprint)|const FOLD/, 'window/WorkspaceTaskFrame.jsx': /^\s+`  .+` ?\+?,?$/,
};
const LOG = /logger\.|console\.|\blog\(|%c|throw new|^\s*L\./;

describe('source text', () => {
  it('every Turkish text goes through t()', () => {
    const found = [];
    for (const file of files(SRC)) {
      const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
      code.split(/\r?\n/).forEach((raw, i) => {
        const line = raw.replace(/(^|\s)\/\/.*$/, '');
        if (!/[ğşıİĞŞüöçÜÖÇ]/.test(line) || LOG.test(raw) || NOT_TEXT[rel(file)]?.test(line)) return;
        if (/['"`>][^'"`<>]*[ğşıİĞŞüöçÜÖÇ]/.test(line)) found.push(`${rel(file)}:${i + 1} ${line.trim().slice(0, 100)}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('nothing is smaller than 11 px but badges and chart figures', () => {
    const SMALL = new Set([
      'desktop/ManageIconsDialog.jsx', 'files/CompactTabs.jsx', 'files/DragGhost.jsx', 'files/SearchField.jsx', 'taskbar/AppLauncher.jsx',
      'taskbar/DeviceCenter.jsx', 'taskbar/LanguagePicker.jsx', 'taskbar/MediaWidget.jsx', 'taskbar/TaskbarApp.jsx',
      'taskbar/launcher/LauncherSections.jsx', 'telemetry/TimeChart.jsx', 'ui/Switch.jsx', 'window/LatencyHudOverlay.jsx',
    ]);
    const found = files(SRC).filter((file) => {
      const code = fs.readFileSync(file, 'utf8');
      // A picture of a desktop and the digits inside an icon: drawings, not text to read.
      if (/WallpaperParts|Transport/.test(file)) return false;
      return /text-\[[0-9](\.\d+)?px\]/.test(code) || (/text-\[10(\.\d+)?px\]/.test(code) && !SMALL.has(rel(file)));
    });
    expect(found.map(rel)).toEqual([]);
  });
});
