// A link copied on the phone, offered as "PC'de aç" on the window whose app copied it (backend: clipboard/sync.py, `clipboard_link_copied`).
// It is an offer: used, replaced, expired after 30 s, or gone with its window. A copy that has no window becomes a message to tap.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/lib/openExternal.js', async (original) => ({ ...(await original()), openExternal: vi.fn().mockResolvedValue(true) }));
const shell = vi.hoisted(() => ({ secondary: false }));
vi.mock('../src/lib/tauriShell.js', async (original) => ({
  ...(await original()),
  isSecondaryWebview: () => shell.secondary,
  isFlyoutWebview: () => false,
}));

import { openExternal } from '../src/lib/openExternal.js';
import { handleEvent } from '../src/events/eventStream.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';
import CopiedLinkButton from '../src/window/titlebar/CopiedLinkButton.jsx';
import { COPIED_LINK_TTL_MS, openCopiedLink, useCopiedLink, useCopiedLinkStore } from '../src/links/copiedLinks.js';

const URL1 = 'https://www.reddit.com/r/foss/s/xjXFaDAcps';
const URL2 = 'https://www.reddit.com/r/hukuk/s/abcdef';
const offer = (over = {}) => ({ web_url: URL1, host: 'reddit.com', window_id: 'w1', package: 'com.reddit.frontpage', ...over });

let pushToast;
beforeEach(() => {
  vi.useFakeTimers();
  shell.secondary = false;
  openExternal.mockClear().mockResolvedValue(true);
  pushToast = vi.fn();
  useSystemStore.setState({ pushToast });
  useWindowStore.setState({ windows: [{ id: 'w1', package: 'com.reddit.frontpage' }, { id: 'w2', package: 'com.whatsapp' }] });
  useCopiedLinkStore.getState().reset();
});
afterEach(() => {
  cleanup();
  useCopiedLinkStore.getState().reset();
  vi.useRealTimers();
});

const mine = (id = 'w1') => useCopiedLinkStore.getState().byWindow[id] ?? null;

describe('the offer on a window', () => {
  it('lives on the window the link was copied in, and on no other', () => {
    expect(useCopiedLinkStore.getState().offer(offer())).toBe('window');
    expect(mine()).toMatchObject({ url: URL1, host: 'reddit.com' });
    expect(mine('w2')).toBeNull();
    expect(pushToast).not.toHaveBeenCalled();
  });

  it('is over after thirty seconds, and not a moment before', () => {
    useCopiedLinkStore.getState().offer(offer());
    act(() => { vi.advanceTimersByTime(COPIED_LINK_TTL_MS - 1); });
    expect(mine()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(mine()).toBeNull();
  });

  it('a newer copy replaces it and the thirty seconds start over', () => {
    useCopiedLinkStore.getState().offer(offer());
    act(() => { vi.advanceTimersByTime(20_000); });
    useCopiedLinkStore.getState().offer(offer({ web_url: URL2 }));
    expect(mine().url).toBe(URL2);
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(mine()?.url).toBe(URL2);                      // the first timer did not take the new one away
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(mine()).toBeNull();
  });

  it('goes with its window', () => {
    useCopiedLinkStore.getState().offer(offer());
    act(() => { useWindowStore.setState({ windows: [{ id: 'w2', package: 'com.whatsapp' }] }); });
    expect(mine()).toBeNull();
  });

  it('is used once: opened in the browser, then gone', async () => {
    useCopiedLinkStore.getState().offer(offer());
    await act(async () => { expect(await openCopiedLink('w1')).toBe(true); });
    expect(openExternal).toHaveBeenCalledWith(URL1);
    expect(mine()).toBeNull();
    await act(async () => { expect(await openCopiedLink('w1')).toBe(false); });   // nothing left to open
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('stays when no browser could be asked, and says so', async () => {
    openExternal.mockResolvedValue(false);
    useCopiedLinkStore.getState().offer(offer());
    await act(async () => { expect(await openCopiedLink('w1')).toBe(false); });
    expect(mine()).not.toBeNull();
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), { tone: 'error' });
  });

  it.each([
    ['http', 'http://www.reddit.com/r/foss'],
    ['javascript', 'javascript:alert(1)'],
    ['nothing', undefined],
    ['a number', 5],
  ])('an address that is %s is not offered at all', (_name, web_url) => {
    expect(useCopiedLinkStore.getState().offer(offer({ web_url }))).toBeNull();
    expect(mine()).toBeNull();
    expect(pushToast).not.toHaveBeenCalled();
  });
});

describe('a copy with no window to put it on', () => {
  it.each([
    ['copied on the phone’s own screen', { window_id: null }],
    ['a window that is not open any more', { window_id: 'w-gone' }],
  ])('%s: a message the user can tap, for as long as the offer would live', async (_name, over) => {
    expect(useCopiedLinkStore.getState().offer(offer(over))).toBe('message');
    expect(Object.keys(useCopiedLinkStore.getState().byWindow)).toEqual([]);
    const [message, options] = pushToast.mock.calls[0];
    expect(message).toBe('reddit.com kopyalandı · PC\'de aç');
    expect(options).toMatchObject({ tone: 'info', durationMs: COPIED_LINK_TTL_MS });
    await act(async () => { await options.onClick(); });
    expect(openExternal).toHaveBeenCalledWith(URL1);
  });
});

describe('from the backend\'s event stream', () => {
  it('clipboard_link_copied reaches the window', () => {
    handleEvent({ type: 'clipboard_link_copied', payload: offer() });
    expect(mine()?.url).toBe(URL1);
  });

  it('the panels and the PiP have no header to put it in: only the main window keeps it', () => {
    shell.secondary = true;
    handleEvent({ type: 'clipboard_link_copied', payload: offer() });
    expect(mine()).toBeNull();
    expect(pushToast).not.toHaveBeenCalled();
  });
});

describe('the header pill', () => {
  const renderPill = (props) => render(<CopiedLinkButton windowId="w1" density="full" enabled {...props} />);

  it('is not there without an offer', () => {
    renderPill();
    expect(screen.queryByTestId('titlebar-copied-link')).toBeNull();
  });

  it('comes with the offer: the words in a wide header, the site in the tooltip', () => {
    renderPill();
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    const pill = screen.getByRole('button', { name: "PC'de aç (reddit.com)" });
    expect(pill).toHaveTextContent("PC'de aç");
    expect(pill).toHaveAttribute('data-tooltip', "PC'de aç (reddit.com)");
  });

  it.each(['medium', 'narrow'])('a %s header gets the icon alone, with the same name', (density) => {
    renderPill({ density });
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    const button = screen.getByRole('button', { name: "PC'de aç (reddit.com)" });
    expect(button).not.toHaveTextContent("PC'de aç");
  });

  it('a click opens the page and takes the pill away', async () => {
    renderPill();
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /reddit\.com/ })); });
    expect(openExternal).toHaveBeenCalledWith(URL1);
    expect(mine()).toBeNull();
  });

  it('is only on a window of a phone app', () => {
    renderPill({ enabled: false });
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    expect(screen.queryByTestId('titlebar-copied-link')).toBeNull();
  });

  it('is not on another window', () => {
    renderPill({ windowId: 'w2' });
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    expect(screen.queryByTestId('titlebar-copied-link')).toBeNull();
  });
});

describe('useCopiedLink', () => {
  it('follows the offer and lets go when it ends', () => {
    const { result } = renderHook(() => useCopiedLink('w1'));
    expect(result.current).toBeNull();
    act(() => { useCopiedLinkStore.getState().offer(offer()); });
    expect(result.current).toMatchObject({ url: URL1 });
    act(() => { vi.advanceTimersByTime(COPIED_LINK_TTL_MS); });
    expect(result.current).toBeNull();
  });
});
