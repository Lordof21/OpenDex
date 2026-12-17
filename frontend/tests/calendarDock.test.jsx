// The notification panel's "today" area, laid out as Windows lays out its own: closed it is the date on one line and the focus timer.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CalendarDock from '../src/taskbar/CalendarDock.jsx';

const view = () => render(
  <CalendarDock now={new Date(2026, 11, 16, 21, 22)} reduced focus={{ minutes: 35, onMinutes() {}, active: false, clock: '35:00', onToggle() {} }} />,
);
afterEach(cleanup);

describe('CalendarDock', () => {
  it('closed: the date on one line, no week strip and no month', () => {
    view();
    const header = screen.getByRole('button', { expanded: false });
    expect(header.textContent).toMatch(/16 Aralık Çarşamba/);
    for (const day of ['14', '15', '17', '18', '19', '20']) expect(screen.queryByText(day)).toBeNull();
  });

  it('closed: the focus timer is right under it', () => {
    view();
    expect(screen.getByText('35')).toBeTruthy();
    expect(screen.getByText('Odaklanma')).toBeTruthy();
  });

  it('a press on the date opens the month', () => {
    view();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByText(/Aralık 2026/)).toBeTruthy();
    expect(screen.getByText('28')).toBeTruthy();
  });
});
