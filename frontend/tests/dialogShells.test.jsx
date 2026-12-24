// ui/Dialog'a taşınan kabuk: "Cihaz bağla" penceresi Esc ile kapanır.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}), put: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));

import ConnectDialog from '../src/devices/ConnectDialog.jsx';

afterEach(cleanup);

describe('ConnectDialog (ui/Dialog)', () => {
  it('diyalog olarak çizilir; Esc onClose çağırır', async () => {
    const onClose = vi.fn();
    render(<ConnectDialog open onClose={onClose} />);
    await act(async () => {});
    expect(screen.getByRole('dialog', { name: 'Cihaz bağla' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
