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
