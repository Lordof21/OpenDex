// The one tooltip layer of a page: a `title` becomes the app's own box and is given back afterwards.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Tooltips, { TOOLTIP_DELAY_MS } from '../src/ui/Tooltips.jsx';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const show = () => act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS); });

describe('Tooltips', () => {
  it('draws a title itself, so the system box never appears, and gives the title back', () => {
    render(<><button type="button" title="Sesi kapat"><svg /></button><p>başka</p><Tooltips /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    expect(button.getAttribute('title')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Sesi kapat');
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('Sesi kapat');
    fireEvent.pointerOver(screen.getByText('başka'));
    expect(button.getAttribute('title')).toBe('Sesi kapat');
  });

  it('reads data-tooltip too, and says nothing about a name already on screen', () => {
    render(<><button type="button" data-tooltip="Telefonlar">POCO</button><button type="button" title="Dosyalar">Dosyalar</button><Tooltips /></>);
    fireEvent.pointerOver(screen.getByRole('button', { name: 'Dosyalar' }));
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerOver(screen.getByRole('button', { name: 'POCO' }));
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('Telefonlar');
  });
});

describe('names that are on screen', () => {
  it('draws a plain title in the app\'s style where no panel has a layer of its own (the app drawer\'s tiles)', () => {
    render(<><button type="button" title="YouTube — Video paylaşım"><svg /></button><p>başka</p><Tooltips /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    expect(button.getAttribute('title')).toBeNull();           // the system's plain box never appears
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('YouTube — Video paylaşım');
    fireEvent.pointerOver(screen.getByText('başka'));
    expect(button.getAttribute('title')).toBe('YouTube — Video paylaşım');
  });

  it('a name that is already on screen in full says nothing new — and no system box either', () => {
    render(<><button type="button" title="YouTube">YouTube</button><Tooltips /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('title')).toBeNull();
  });

  it('`data-tooltip-cut`: said only while something in it is cut short', () => {
    render(<><button type="button" data-tooltip={'Davranış\nTam ekran'} data-tooltip-cut="">Davranış<span data-testid="value">Tam…</span></button><p>başka</p><Tooltips /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    Object.defineProperty(screen.getByTestId('value'), 'scrollWidth', { value: 90, configurable: true });
    fireEvent.pointerOver(screen.getByText('başka'));
    fireEvent.pointerOver(button);
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('Davranış\nTam ekran');
  });

  it('nothing is drawn by the element itself any more: a panel would cut it off', () => {
    const css = readFileSync(resolve(__dirname, '../src/index.css'), 'utf8');
    expect(css).not.toMatch(/\[data-tooltip[^\]]*\][^{]*::(after|before)/);
  });
});
