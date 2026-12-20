// The tray panel's one tooltip layer: a `title` becomes the app's own box and is given back afterwards.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FlyoutTooltips, { TOOLTIP_DELAY_MS } from '../src/ui/FlyoutTooltips.jsx';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const show = () => act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS); });

describe('FlyoutTooltips', () => {
  it('draws a title itself, so the system box never appears, and gives the title back', () => {
    render(<><button type="button" title="Sesi kapat"><svg /></button><p>başka</p><FlyoutTooltips /></>);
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
    render(<><button type="button" data-tooltip="Telefonlar">POCO</button><button type="button" title="Dosyalar">Dosyalar</button><FlyoutTooltips /></>);
    fireEvent.pointerOver(screen.getByRole('button', { name: 'Dosyalar' }));
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerOver(screen.getByRole('button', { name: 'POCO' }));
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('Telefonlar');
  });
});

describe('FlyoutTooltips titlesOnly — the one layer of a whole page', () => {
  it('draws a plain title in the app\'s style where no panel has a layer of its own (the app drawer\'s tiles)', () => {
    render(<><button type="button" title="YouTube — Video paylaşım"><svg /></button><p>başka</p><FlyoutTooltips titlesOnly /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    expect(button.getAttribute('title')).toBeNull();           // the system's plain box never appears
    show();
    expect(screen.getByRole('tooltip').textContent).toBe('YouTube — Video paylaşım');
    fireEvent.pointerOver(screen.getByText('başka'));
    expect(button.getAttribute('title')).toBe('YouTube — Video paylaşım');
  });

  it('a name that is already on screen in full says nothing new — and no system box either', () => {
    render(<><button type="button" title="YouTube">YouTube</button><FlyoutTooltips titlesOnly /></>);
    const button = screen.getByRole('button');
    fireEvent.pointerOver(button);
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('title')).toBeNull();
  });

  it('leaves a data-tooltip to the stylesheet (it would show twice) and a panel to its own layer', () => {
    render(
      <>
        <button type="button" data-tooltip="CSS ipucu" title="x">A</button>
        <div data-taskbar-panel=""><button type="button" title="Panelde">B</button></div>
        <FlyoutTooltips titlesOnly />
      </>,
    );
    fireEvent.pointerOver(screen.getByRole('button', { name: 'A' }));
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerOver(screen.getByRole('button', { name: 'B' }));
    show();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.getByRole('button', { name: 'B' }).getAttribute('title')).toBe('Panelde');   // untouched
  });
});
