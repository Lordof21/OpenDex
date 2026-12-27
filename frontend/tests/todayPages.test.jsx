// The notification panel's two tiles about today, and the pages they grow into.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CalendarPage, FocusPage, TodayTiles } from '../src/taskbar/TodayPages.jsx';

const NOW = new Date(2026, 11, 27, 15, 0);
const focus = (over = {}) => ({ minutes: 35, onMinutes: vi.fn(), active: false, clock: '35:00', onToggle: vi.fn(), ...over });

afterEach(cleanup);

describe('the two tiles', () => {
  it('the date opens the calendar; the timer starts without leaving the panel, its text opens its page', () => {
    const onOpen = vi.fn();
    const timer = focus();
    render(<TodayTiles now={NOW} focus={timer} onOpen={onOpen} />);
    expect(screen.getByRole('button', { name: 'Takvimi genişlet' })).toHaveTextContent('27');
    fireEvent.click(screen.getByRole('button', { name: 'Takvimi genişlet' }));
    expect(onOpen).toHaveBeenLastCalledWith('calendar');
    fireEvent.click(screen.getByRole('button', { name: 'Odaklanma' }));
    expect(timer.onToggle).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Odak · 35/ }));
    expect(onOpen).toHaveBeenLastCalledWith('focus');
  });

  it('a running session shows what is left', () => {
    render(<TodayTiles now={NOW} focus={focus({ active: true, clock: '12:34' })} onOpen={() => {}} />);
    expect(screen.getByText('12:34')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Durdur' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('the calendar', () => {
  it('shows this month and the next; today is marked once', () => {
    render(<CalendarPage now={NOW} onBack={() => {}} />);
    expect(screen.getByRole('region', { name: 'Aralık 2026' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ocak 2027' })).toBeInTheDocument();
    expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
    expect(document.querySelector('[aria-current="date"]')).toHaveTextContent('27');
  });

  it('goes from month to month and back to today', () => {
    render(<CalendarPage now={NOW} onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    expect(screen.queryByRole('region', { name: 'Aralık 2026' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bugün' }));
    expect(screen.getByRole('region', { name: 'Aralık 2026' })).toBeInTheDocument();
  });

  it('a month is picked from the year', () => {
    render(<CalendarPage now={NOW} onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Yıl ve ay seçimi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mar' }));
    expect(screen.getByRole('region', { name: 'Mart 2026' })).toBeInTheDocument();
  });
});

describe('the focus page', () => {
  it('a length is one press or five minutes a step; while it runs it cannot be changed', () => {
    const timer = focus();
    const { rerender } = render(<FocusPage focus={timer} onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^50/ }));
    expect(timer.onMinutes).toHaveBeenLastCalledWith(50);
    fireEvent.click(screen.getByRole('button', { name: 'Odak süresini azalt' }));
    expect(timer.onMinutes).toHaveBeenLastCalledWith(30);
    rerender(<FocusPage focus={focus({ active: true, clock: '10:00' })} onBack={() => {}} />);
    expect(screen.getByRole('button', { name: /^50/ }).closest('[inert]')).not.toBeNull();
    expect(within(document.body).getByText('10:00')).toBeInTheDocument();
  });
});
