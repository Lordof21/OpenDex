// The settings panel's fallbacks (shown until the stored settings arrive) must be the backend's own defaults.
import fs from 'node:fs';
import path from 'node:path';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/state/ThemeContext.jsx', () => ({ useTheme: () => ({ theme: 'light', setTheme: vi.fn() }) }));
import { useSettingsController } from '../src/settings/useSettingsController.js';

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'api', 'openapi.json'), 'utf8'))
  .components.schemas.ProjectSettings.properties;
const stored = (key) => schema[key].default;

// interface value -> the backend field and, where the two differ in spelling, how the interface shows it
const FIELDS = {
  smartResize: ['dynamic_resolution_enabled'],
  resolution: ['resolution_mode'],
  codec: ['video_codec'],
  subpixel: ['pixel_perfect_dpr'],
  instantResize: ['resize_instant_apply'],
  sharpen: ['sharpening_mode', (v) => (v === 'adaptive' ? 'smart' : v)],
  stealth: ['stealth_dpi_enabled'],
  densityRefresh: ['density_refresh_enabled'],
  densityRefreshHard: ['density_refresh_hard'],
  handoffPrelanding: ['handoff_prelanding'],
  fps: ['max_fps', String],
  bitrate: ['video_bit_rate', (v) => String(v / 1_000_000)],
  fit: ['video_fit_mode'],
  audioRoute: ['audio_output_mode'],
  audioCodec: ['audio_codec', (v) => (v === 'raw' ? 'pcm' : v)],
  dimPhone: ['screen_off_while_mirroring'],
  windowingMode: ['windowing_mode', (v) => (v === 'hybrid_auto' ? 'hybrid' : v)],
  handoffWindowing: ['phone_handoff_windowing'],
  appClosed: ['app_closed_behavior'],
  windowClose: ['window_close_action'],
  headerHover: ['header_hover_mode'],
  dpLock: ['dp_lock_enabled'],
};

describe('settings fallbacks', () => {
  it('match the backend schema', () => {
    const { result } = renderHook(() => useSettingsController());
    const shown = Object.fromEntries(Object.keys(FIELDS).map((key) => [key, result.current.values[key]]));
    const expected = Object.fromEntries(Object.entries(FIELDS).map(([key, [field, as = (v) => v]]) => [key, as(stored(field))]));
    expect(shown).toEqual(expected);
  });
});
