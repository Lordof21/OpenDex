// A heads-up notification must always leave by itself. Field report 2026-12-16: now and then one stayed on screen until the
// user hovered it and moved away, which is what restarts a countdown that is paused or was never started.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

vi.mock('../src/notifications/NotificationSound.js', () => ({ playNotificationEarcon: () => {} }));
vi.mock('../src/notifications/NotificationCard.jsx', () => ({ default: ({ footer }) => <div data-testid="card">{footer}</div> }));

import HeadsUpToast, { TOAST_DURATION_MS } from '../src/notifications/HeadsUpToast.jsx';
import ToastContainer from '../src/notifications/ToastContainer.jsx';
import { useNotificationStore } from '../src/state/notificationStore.js';

const message = (id, text = 'Selam') => ({ id, package: 'org.telegram.messenger', category: 'msg', title: 'Murat', text });
const arrive = (id, text) => act(() => { useNotificationStore.getState().addNotification(message(id, text)); });
const onScreen = () => useNotificationStore.getState().activeToasts.map((t) => t.id);
const wait = (ms) => act(() => { vi.advanceTimersByTime(ms); });
const stack = (view) => view.container.querySelector('aside > div');

beforeEach(() => {
  vi.useFakeTimers();
  useNotificationStore.setState({ notifications: [], activeToasts: [], soundEnabled: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the pointer was over a notification that is gone now', () => {
  it('closed under the pointer: the next one still leaves by itself', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    fireEvent.mouseEnter(stack(view));
    act(() => { useNotificationStore.getState().dismissToast('a'); }); // no mouseleave: the element went away, not the pointer
    wait(1000);
    arrive('b');
    wait(TOAST_DURATION_MS + 100);
    expect(onScreen()).toEqual([]);
  });

  it('removed on the phone under the pointer: the same', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    fireEvent.mouseEnter(stack(view));
    act(() => { useNotificationStore.getState().applyBackendEvent({ type: 'notification_cleared', payload: { id: 'a' } }); });
    arrive('b');
    wait(TOAST_DURATION_MS + 100);
    expect(onScreen()).toEqual([]);
  });

  it('the pointer crossed the card while it was fading out: the same', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    wait(TOAST_DURATION_MS + 10);
    fireEvent.mouseEnter(stack(view)); // nothing is listed any more, only the exit animation is under the pointer
    arrive('b');
    wait(TOAST_DURATION_MS + 100);
    expect(onScreen()).toEqual([]);
  });

  it('one of two was closed and the stack shrank away from the pointer: the other leaves once the pointer moves elsewhere', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    arrive('b');
    fireEvent.mouseEnter(stack(view));
    act(() => { useNotificationStore.getState().dismissToast('b'); });
    fireEvent.pointerMove(document.body);
    wait(TOAST_DURATION_MS + 100);
    expect(onScreen()).toEqual([]);
  });
});

describe('hovering still does what it is for', () => {
  it('holds the notification while the pointer is on it', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    fireEvent.mouseEnter(stack(view));
    wait(TOAST_DURATION_MS * 3);
    expect(onScreen()).toEqual(['a']);
  });

  it('moving within it does not release it', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    fireEvent.mouseEnter(stack(view));
    fireEvent.pointerMove(stack(view));
    wait(TOAST_DURATION_MS * 3);
    expect(onScreen()).toEqual(['a']);
  });

  it('and lets it go after the pointer leaves', () => {
    const view = render(<ToastContainer />);
    arrive('a');
    fireEvent.mouseEnter(stack(view));
    wait(2000);
    fireEvent.mouseLeave(stack(view));
    wait(TOAST_DURATION_MS + 100);
    expect(onScreen()).toEqual([]);
  });
});

describe('a second message in the same chat', () => {
  // The same notification id, so the same mounted card: when it arrives while the card is fading out, the card stays.
  it('that lands while the card is fading out gets a countdown of its own', () => {
    const dismissToast = vi.fn();
    useNotificationStore.setState({ dismissToast });
    const card = (toastSeq) => <HeadsUpToast toast={{ ...message('a'), toastSeq }} />;
    const view = render(card(1));
    wait(TOAST_DURATION_MS + 10);
    expect(dismissToast).toHaveBeenCalledTimes(1);
    view.rerender(card(2));
    wait(TOAST_DURATION_MS + 10);
    expect(dismissToast).toHaveBeenCalledTimes(2);
  });

  it('every arrival is told apart from the one before it', () => {
    arrive('a', 'bir');
    const first = useNotificationStore.getState().activeToasts[0].toastSeq;
    arrive('a', 'iki');
    expect(useNotificationStore.getState().activeToasts[0].toastSeq).toBeGreaterThan(first);
  });
});
