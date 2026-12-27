// The glass tiers (index.css, the block "Cam katmanları"): `backdrop-filter` re-blurs its area whenever anything behind it changes, which over
// a live video is every frame (measured: ~8 points of GPU 3D and ~35-65 MB of GPU memory in one scene). So the filter is written in ONE place
// and handed out by three classes; no component writes its own. These checks keep it that way.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const sources = walk(SRC).filter((file) => /\.(jsx?|mjs)$/.test(file));
const rel = (file) => path.relative(SRC, file).replaceAll('\\', '/');
// Comments may talk about the filter; only code counts.
const code = (file) => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const usersOf = (pattern) => sources.filter((file) => pattern.test(code(file))).map(rel).sort();

describe('glass tiers', () => {
  it('no component writes a backdrop blur of its own (backdrop-blur-none, which switches one off, is fine)', () => {
    expect(usersOf(/backdrop-blur(?!-none)|backdropFilter|backdrop-filter/)).toEqual([]);
  });

  it('in the stylesheet every backdrop-filter is one of the two tokens, the two steps of the progressive one, or off', () => {
    const css = fs.readFileSync(path.join(SRC, 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const values = [...css.matchAll(/(?:-webkit-)?backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(['var(--glass-filter)', 'var(--frost-filter)', 'blur(6px)', 'blur(20px)', 'none']).toContain(value);
  });

  it('the real blur (.liquid-glass-panel) stays on the small cards that float over a cover; the removed scrim class is gone', () => {
    expect(usersOf(/liquid-glass-panel/)).toEqual(['taskbar/media-center/SessionPeek.jsx']);
    expect(usersOf(/liquid-glass-scrim/)).toEqual([]);
  });

  it('frost is for what is open for a moment; what stays (settings, a pad or a badge over a game) keeps the free edge tier', () => {
    const frosted = usersOf(/(^|[\s"'`])frost(?![-\w])/m);
    for (const panel of ['taskbar/PanelShell.jsx', 'taskbar/DeviceCenter.jsx', 'taskbar/ClockCalendar.jsx', 'window/titlebar/HubPanel.jsx', 'ui/Menu.jsx']) expect(frosted).toContain(panel);
    for (const stays of ['settings/SettingsPanel.jsx', 'gamepad/VirtualPad.jsx', 'keymapper/MouseLookBadge.jsx', 'window/LatencyHudOverlay.jsx']) expect(frosted).not.toContain(stays);
  });

  it('the veil blur (.glass-veil) is the canvas overlays\' own: they cover a picture that is not moving', () => {
    expect(usersOf(/glass-veil/)).toEqual(['window/canvas-overlays/overlayKit.jsx']);
  });

  it('every opacity modifier written in a class exists in Tailwind\'s scale (an unknown one, like /92, makes no CSS at all: no tint, no blur)', () => {
    const allowed = new Set([...Array(21).keys()].map((i) => i * 5).concat([6, 8, 12])); // the default scale + tailwind.config's 6, 8, 12
    const bad = [];
    for (const file of sources) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?<![\w\[\]-])((?:[a-z-]+:)*(?:bg|text|border|ring|from|to|via|shadow|stroke|fill|outline|divide|decoration|accent|caret|placeholder)-[a-z][a-z0-9-]*)\/(\d{1,3})(?![\d\]%.])/g)) {
        if (!allowed.has(Number(m[2]))) bad.push(`${rel(file)}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the small glass controls (.liquid-glass) are the cover page\'s own', () => {
    expect(usersOf(/(^|[\s"'`])liquid-glass(?![-\w])/m)).toEqual([
      'taskbar/media-center/MediaCenter.jsx',
      'taskbar/media-center/SessionTabs.jsx',
      'ui/GlassBack.jsx',
    ]);
  });

  it('reduced transparency turns every glass tier flat', () => {
    const css = fs.readFileSync(path.join(SRC, 'index.css'), 'utf8');
    const block = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce)'));
    expect(block).toMatch(/\.liquid-glass[\s\S]*backdrop-filter: none/);
    expect(block).toMatch(/\.mica \{ background-image: none/);
  });
});

describe('glass without a blur must still be readable', () => {
  // A surface that carries text over a live picture had its readability from the blur behind it; without one it needs a body of its own.
  const lowOpacity = (file) => {
    const found = [];
    for (const line of code(file).split('\n')) {
      if (!/liquid-edge/.test(line)) continue;
      for (const m of line.matchAll(/(?<![:\w-])bg-(?:popover|background|card|frame|black)\/(\d+)/g)) {
        if (Number(m[1]) < 70) found.push(m[0]);
      }
    }
    return found;
  };

  it('no edge-tier surface is more see-through than 30 %', () => {
    const offenders = Object.fromEntries(sources.map((file) => [rel(file), lowOpacity(file)]).filter(([, found]) => found.length));
    expect(offenders).toEqual({});
  });

  it('the stream telemetry (over a game) uses the strong scrim', () => {
    const hud = code(path.join(SRC, 'window/LatencyHudOverlay.jsx'));
    expect(hud).toContain('bg-[var(--scrim-strong)]');
    expect(hud).not.toMatch(/bg-scrim(?![-\w])/);
  });
});
