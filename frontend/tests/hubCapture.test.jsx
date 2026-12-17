// The Hub's "Yakala" card: a screenshot, a part of the window, a recording — and a recording that is running shows its time.
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HubPanel } from '../src/window/titlebar/HubPanel.jsx';
import { useRecordingStore } from '../src/window/recording.js';

afterEach(() => {
  cleanup();
  useRecordingStore.setState({ since: {} });
  vi.useRealTimers();
});

const handlers = () => ({ winId: 'w1', onShot: vi.fn(), onArea: vi.fn(), onRecord: vi.fn() });

describe('the capture card', () => {
  it('has three tiles, each doing its own thing', () => {
    const capture = handlers();
    render(<HubPanel capture={capture} />);
    fireEvent.click(screen.getByTestId('hub-shot'));
    fireEvent.click(screen.getByTestId('hub-area'));
    fireEvent.click(screen.getByTestId('hub-record'));
    expect(capture.onShot).toHaveBeenCalledTimes(1);
    expect(capture.onArea).toHaveBeenCalledTimes(1);
    expect(capture.onRecord).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Yakala')).toBeTruthy();
  });

  it('is not there for a window that has no picture', () => {
    render(<HubPanel />);
    expect(screen.queryByTestId('hub-shot')).toBeNull();
    render(<HubPanel capture={handlers()} variant="workspace-crop" />);
    expect(screen.queryByTestId('hub-area')).toBeNull();
  });

  it('turns the recording tile into a stop with the time while it runs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 12, 0, 0));
    render(<HubPanel capture={handlers()} />);
    expect(screen.getByTestId('hub-record').textContent).toContain('Video kaydı');
    act(() => useRecordingStore.setState({ since: { w1: Date.now() - 65_000 } }));
    expect(screen.getByTestId('hub-record').textContent).toContain('Durdur 1:05');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByTestId('hub-record').textContent).toContain('Durdur 1:08');
  });

  it('another window\'s recording does not change this one\'s tile', () => {
    render(<HubPanel capture={handlers()} />);
    act(() => useRecordingStore.setState({ since: { other: Date.now() - 5000 } }));
    expect(screen.getByTestId('hub-record').textContent).toContain('Video kaydı');
  });
});
