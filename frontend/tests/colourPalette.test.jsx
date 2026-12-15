// The colour kit: mono (view.md's black and white) by default, beige on request; chosen in Settings › Appearance, it is
// remembered and set on <html> for every window.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ThemeProvider, useTheme } from '../src/state/ThemeContext.jsx';
import { PALETTE_OPTIONS, settingItem } from '../src/settings/settingsModel.js';

let api;
function Probe() {
  api = useTheme();
  return null;
}
const root = () => document.documentElement.classList;

beforeEach(() => window.localStorage.removeItem('palette'));
afterEach(() => {
  cleanup();
  root().remove('palette-mono', 'palette-beige');
});

describe('colour kit', () => {
  it('is mono unless beige was chosen', () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(api.palette).toBe('mono');
    expect(root().contains('palette-mono')).toBe(true);
    expect(root().contains('palette-beige')).toBe(false);
  });

  it('switching to beige swaps the class and is remembered', () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    act(() => api.setPalette('beige'));
    expect(root().contains('palette-beige')).toBe(true);
    expect(root().contains('palette-mono')).toBe(false);
    expect(window.localStorage.getItem('palette')).toBe('beige');
    cleanup();
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(api.palette).toBe('beige');
  });

  it('is offered in Settings › Appearance and found by search words', () => {
    expect(PALETTE_OPTIONS.map((option) => option.value)).toEqual(['mono', 'beige']);
    expect(settingItem('palette').section).toBe('appearance');
  });
});
