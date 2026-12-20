// The Apps tab: the letter rail jumps and lights up where it landed, and the arrow keys / Enter move through the apps.
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const APPS = ['Alpha', 'Apex', 'Arc', 'Bravo', 'Beta', 'Bolt', 'Chrome', 'Clock', 'Cube'].map((name) => ({ package: `com.${name.toLowerCase()}`, display_name: name }));
vi.mock('../src/flyout/useApps.js', () => ({ useApps: () => APPS }));
const openFromPanel = vi.fn();
vi.mock('../src/flyout/openFromPanel.js', () => ({ openFromPanel: (...a) => openFromPanel(...a) }));

import AppsPane from '../src/flyout/panes/AppsPane.jsx';
import { useFlyoutStore } from '../src/flyout/flyoutStore.js';
import { useLauncherStore } from '../src/taskbar/launcher/launcherStore.js';

beforeEach(() => {
  useFlyoutStore.setState({ tab: 'apps', view: null, search: '' });
  useLauncherStore.setState({ favorites: [], hidden: [], usage: {}, view: 'grid' });
  Element.prototype.scrollIntoView = vi.fn();
  openFromPanel.mockClear();
});
afterEach(cleanup);

const tile = (name) => screen.getByRole('button', { name });

describe('Apps tab — letter rail', () => {
  it('a jump scrolls to the letter, lights up its apps and keeps the letter lit in the rail', () => {
    render(<AppsPane />);
    const rail = screen.getByRole('navigation');
    fireEvent.click(rail.querySelector('button:nth-child(2)'), { detail: 1 });          // "B"
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(tile('Bravo').className).toContain('apps-landed');
    expect(tile('Bolt').className).toContain('apps-landed');
    expect(tile('Alpha').className).not.toContain('apps-landed');
    expect(rail.querySelector('button[aria-current="true"]').textContent).toBe('B');
  });

  it('from the keyboard (Enter on a letter) the focus goes into that letter, and Up / Down walk the rail', () => {
    render(<AppsPane />);
    const rail = screen.getByRole('navigation');
    const letters = [...rail.querySelectorAll('button')];
    letters[0].focus();
    fireEvent.keyDown(rail, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(letters[1]);
    fireEvent.click(letters[1], { detail: 0 });                                          // Enter on a button is a click with detail 0
    expect(document.activeElement).toBe(tile('Beta'));
  });
});

describe('Apps tab — arrow keys', () => {
  it('walk the tiles and cross to the next row; Up from the first row returns to the search box', () => {
    render(<AppsPane />);
    const first = tile('Alpha');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tile('Apex'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });                      // 5 columns: five places on in the sorted list
    expect(document.activeElement.getAttribute('aria-label')).toBe('Chrome');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(tile('Apex'));
    fireEvent.keyDown(tile('Alpha'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(document.querySelector('[data-apps-search]'));
  });

  it('Down from the search box enters the apps, Enter opens, Shift+Enter opens on the phone', () => {
    render(<AppsPane />);
    const search = document.querySelector('[data-apps-search]');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(tile('Alpha'));
    fireEvent.keyDown(document.activeElement, { key: 'Enter', shiftKey: true });
    expect(openFromPanel).toHaveBeenCalledWith(expect.objectContaining({ package: 'com.alpha' }), 'phone');
    fireEvent.click(tile('Alpha'));
    expect(openFromPanel).toHaveBeenLastCalledWith(expect.objectContaining({ package: 'com.alpha' }), 'pc');
  });
});
