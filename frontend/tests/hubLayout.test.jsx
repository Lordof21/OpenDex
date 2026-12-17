// The window Hub in windows of every shape: names and choices must stay readable when it is narrow, and a short wide window gets two columns.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { hubLayout, narrowColumns } from '../src/window/titlebar/hubLayout.js';
import { HubPanel } from '../src/window/titlebar/HubPanel.jsx';

describe('hubLayout', () => {
  it.each([
    ['not measured yet', null, { width: null, columns: 1, narrow: false, tiny: false }],
    ['a window with no size (hidden)', { width: 0, height: 0 }, { width: null, columns: 1, narrow: false, tiny: false }],
    ['a big window: the ordinary Hub', { width: 1200, height: 900 }, { width: null, columns: 1, narrow: false, tiny: false }],
    ['wide and short: two columns', { width: 1180, height: 565 }, { width: 600, columns: 2, narrow: false, tiny: false }],
    ['short but not wide enough for two', { width: 615, height: 500 }, { width: null, columns: 1, narrow: false, tiny: false }],
    ['exactly wide enough for two', { width: 616, height: 500 }, { width: 600, columns: 2, narrow: false, tiny: false }],
    ['a phone-shaped window', { width: 280, height: 565 }, { width: null, columns: 1, narrow: true, tiny: false }],
    ['narrow and very short', { width: 260, height: 300 }, { width: null, columns: 1, narrow: true, tiny: true }],
    ['wide and very short', { width: 900, height: 280 }, { width: 600, columns: 2, narrow: false, tiny: true }],
  ])('%s', (_name, box, expected) => {
    expect(hubLayout(box)).toEqual(expected);
  });

  it('a Hub with only the window card is never split', () => {
    expect(hubLayout({ width: 1180, height: 400 }, { canSplit: false }).columns).toBe(1);
  });

  it.each([[2, 2], [3, 3], [4, 2], [6, 3]])('%i choices take %i per line when narrow', (count, columns) => {
    expect(narrowColumns(count)).toBe(columns);
  });
});

describe('HubPanel in its window', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const open = (width, height, props = {}) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
    return render(
      <HubPanel
        title="YouTube"
        onFitMode={() => {}}
        onDynamicDp={() => {}}
        onHeaderMode={() => {}}
        onPrelanding={() => {}}
        {...props}
      />,
    );
  };
  const grid = (testId) => screen.getByTestId(testId).querySelector('[role="radiogroup"]').style.gridTemplateColumns;
  const stacked = (testId) => screen.getByTestId(testId).className.includes('flex-col');

  it('narrow: a three-way setting has its name on a line of its own', () => {
    open(280, 565);
    expect(stacked('hub-dynamic-dp')).toBe(true);
    expect(stacked('hub-header')).toBe(true);
  });

  it('narrow: six choices in threes, four in twos, three on one line', () => {
    open(280, 565);
    expect(grid('hub-fit')).toBe('repeat(3, minmax(0, 1fr))');
    expect(grid('hub-prelanding')).toBe('repeat(2, minmax(0, 1fr))');
    expect(grid('hub-header')).toBe('');
  });

  it('ordinary size: as it always was', () => {
    open(900, 900);
    expect(stacked('hub-dynamic-dp')).toBe(false);
    expect(grid('hub-fit')).toBe('');
    expect(screen.getByTestId('hub-columns').className).not.toContain('grid-cols-2');
  });

  it('wide and short: two columns, on a wider panel', () => {
    open(1180, 565);
    expect(screen.getByTestId('hub-columns').className).toContain('grid-cols-2');
    expect(screen.getByRole('dialog').style.width).toBe('600px');
  });

  it('the crop Hub stays one column', () => {
    open(1180, 400, { variant: 'workspace-crop' });
    expect(screen.getByTestId('hub-columns').className).not.toContain('grid-cols-2');
  });

  it('very short: the name band scrolls with the settings', () => {
    open(280, 300);
    expect(screen.getByTestId('hub-band').parentElement.className).toContain('overflow-y-auto');
  });

  it('otherwise the name band stays pinned above them', () => {
    open(900, 900);
    expect(screen.getByTestId('hub-band').parentElement.className).not.toContain('overflow-y-auto');
  });

  it('the caller still gets the panel element (outside-click closing needs it)', () => {
    const panelRef = { current: null };
    open(900, 900, { panelRef });
    expect(panelRef.current).toBe(screen.getByRole('dialog'));
  });
});
