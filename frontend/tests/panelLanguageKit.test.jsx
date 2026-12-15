// The settings window's kit and the Updates notes in the tray panel's language: one meaning line per choice group (the
// option under the pointer, otherwise the one in force), toggle rows that can speak as switches, releases as opening cards.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../src/lib/openExternal.js', () => ({ openExternal: vi.fn() }));

import { ChoiceGroup, ToggleRow } from '../src/settings/controls.jsx';
import ReleaseNotes from '../src/updates/ReleaseNotes.jsx';

afterEach(cleanup);

const OPTIONS = [
  { value: 'a', label: 'Birinci', description: 'Birincinin anlamı' },
  { value: 'b', label: 'İkinci', description: 'İkincinin anlamı' },
];

describe('ChoiceGroup', () => {
  it('a choice\'s meaning is said once, under the tiles: the one in force, or the one under the pointer', () => {
    render(<ChoiceGroup title="Grup" options={OPTIONS} value="a" onChange={() => {}} />);
    const meaning = screen.getByTestId('choice-meaning');
    expect(meaning).toHaveTextContent('Birincinin anlamı');
    // not written again inside the tiles
    expect(screen.getAllByText('Birincinin anlamı')).toHaveLength(1);

    const second = screen.getByRole('button', { name: /İkinci/ });
    fireEvent.pointerEnter(second);
    expect(meaning).toHaveTextContent('İkincinin anlamı');
    fireEvent.pointerLeave(second);
    expect(meaning).toHaveTextContent('Birincinin anlamı');
  });

  it('pressing a tile chooses it; the chosen one says so', () => {
    const onChange = vi.fn();
    render(<ChoiceGroup title="Grup" options={OPTIONS} value="a" onChange={onChange} readout="12 Mbps" />);
    expect(screen.getByRole('button', { name: /Birinci/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /İkinci/ }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.getByText('12 Mbps')).toBeInTheDocument();
  });
});

describe('ToggleRow', () => {
  it('speaks as a switch when asked, as a pressed button otherwise', () => {
    const { rerender } = render(<ToggleRow title="Otomatik denetim" checked onToggle={() => {}} asSwitch />);
    expect(screen.getByRole('switch', { name: 'Otomatik denetim' })).toHaveAttribute('aria-checked', 'true');
    rerender(<ToggleRow title="Otomatik denetim" checked={false} onToggle={() => {}} />);
    expect(screen.getByRole('button', { name: /Otomatik denetim/ })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('ReleaseNotes', () => {
  const release = (version, notes) => ({ version, notes_md: notes, published_at: '2026-12-01T10:00:00Z', prerelease: false, security: false });

  it('every release is a card: the newest open, the others open when their head is pressed', () => {
    render(<ReleaseNotes heading="Yenilikler" releases={[release('0.9.5', '**New**\n- beş'), release('0.9.4', '**New**\n- dört')]} />);
    const newest = screen.getByTestId('release-0.9.5');
    const older = screen.getByTestId('release-0.9.4');
    expect(within(newest).getByRole('button', { name: /0\.9\.5/ })).toHaveAttribute('aria-expanded', 'true');
    expect(newest).toHaveTextContent('beş');
    const head = within(older).getByRole('button', { name: /0\.9\.4/ });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(older).not.toHaveTextContent('dört');
    fireEvent.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(older).toHaveTextContent('dört');
  });
});
