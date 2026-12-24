// Choosing a part of a window's picture: the drag, what it hands to the screenshot, how Esc steps back, and the shelf.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const shots = [];
const drawn = [];
vi.mock('../src/window/screenshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  takeScreenshot: vi.fn(async (...args) => { shots.push(args); return true; }),
}));

import CaptureLayer from '../src/window/CaptureLayer.jsx';
import { closeArea, hideShelf, openArea, showShelf, useCaptureStore } from '../src/window/captureStore.js';
import { escapeStackDepth } from '../src/lib/escapeStack.js';

const BOX = { left: 0, top: 0, width: 400, height: 800, right: 400, bottom: 800, x: 0, y: 0 };

beforeEach(() => {
  shots.length = 0;
  closeArea();
  hideShelf();
  // Every box is the window: 400 × 800 on the page; the stream behind it is 800 × 1600 (twice that).
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(BOX);
  drawn.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: (source) => drawn.push(source) }));
});
afterEach(() => {
  cleanup();
  closeArea();
  vi.restoreAllMocks();
});

function mount() {
  return render(
    <div>
      <canvas data-window-id="w1" width="800" height="1600" />
      <CaptureLayer winId="w1" />
    </div>,
  );
}

const picker = async (container) => waitFor(() => {
  const el = container.querySelector('[data-capture-picker]');
  expect(el).toBeTruthy();
  return el;
}).then(() => container.querySelector('[data-capture-picker]'));

function drag(element, from, to) {
  fireEvent.pointerDown(element, { clientX: from[0], clientY: from[1], button: 0 });
  fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(window, { clientX: to[0], clientY: to[1] });
}

describe('selecting a part of the picture', () => {
  it('a drag in image mode waits for an answer, like video: handles to adjust, then Take', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    drag(await picker(container), [100, 100], [200, 300]);
    expect(shots).toEqual([]);                                                       // releasing the mouse does not fire
    await waitFor(() => expect(container.querySelector('[data-handle="se"]')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Çek/ }));
    expect(shots).toEqual([['w1', 'WhatsApp', { x: 200, y: 200, w: 200, h: 400 }, expect.any(HTMLCanvasElement)]]);  // the stream's own pixels
    await waitFor(() => expect(useCaptureStore.getState().area).toBeNull());       // the layer leaves after the flash
  });

  it('Enter takes the image of the adjusted rectangle', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    const el = await picker(container);
    drag(el, [100, 100], [200, 300]);
    await waitFor(() => expect(container.querySelector('[data-handle="se"]')).toBeTruthy());
    fireEvent.keyDown(el, { key: 'ArrowRight' });                                    // nudged one pixel before it is taken
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(shots).toHaveLength(1);
    expect(shots[0][2].x).toBe(202);
  });

  it('a click, or a drag that is too short, takes nothing', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    const el = await picker(container);
    drag(el, [100, 100], [104, 103]);
    drag(el, [50, 50], [50, 50]);
    expect(shots).toEqual([]);
    expect(useCaptureStore.getState().area).not.toBeNull();
  });

  it('in video mode the rectangle waits for an answer (it adjusts, it does not fire)', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    drag(await picker(container), [100, 100], [220, 260]);
    expect(shots).toEqual([]);
    await waitFor(() => expect(container.querySelector('[data-handle="se"]')).toBeTruthy());
    expect(screen.getByRole('button', { name: /Kaydı başlat/ })).toBeTruthy();
  });

  it('the size is read in the stream\'s pixels', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    drag(await picker(container), [100, 100], [200, 300]);
    await waitFor(() => expect(screen.getByText('200 × 400')).toBeTruthy());
  });

  it('"Tüm pencere" takes the whole picture', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    await picker(container);
    fireEvent.click(screen.getByRole('button', { name: 'Tüm pencere' }));
    expect(shots).toEqual([['w1', 'WhatsApp', null, expect.any(HTMLCanvasElement)]]);
    expect(useCaptureStore.getState().area).toBeNull();
  });

  it('only the window it was opened for is dimmed', async () => {
    const { container } = mount();
    act(() => openArea('other', 'Chrome', 'image'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(container.querySelector('[data-capture-picker]')).toBeNull();
  });
});

describe('the picture under the selection', () => {
  const live = () => document.querySelector('canvas[data-window-id="w1"]');
  const held = () => screen.queryByTestId('capture-still');

  it('an image is chosen on the frame of the moment it opened, and that frame is what is taken', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    const el = await picker(container);
    expect(held()).toBeTruthy();
    expect(drawn.filter((source) => source === live())).toHaveLength(1);            // copied once, then never looked at again
    drag(el, [100, 100], [200, 300]);
    fireEvent.click(screen.getByRole('button', { name: /Çek/ }));
    expect(shots[0][3]).not.toBe(live());
    expect([shots[0][3].width, shots[0][3].height]).toEqual([800, 1600]);
  });

  it('live and held again: Space or the button; the selection stays, and a new moment is held', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    const el = await picker(container);
    drag(el, [100, 100], [200, 300]);
    fireEvent.click(screen.getByRole('button', { name: /Canlı izle/ }));
    expect(held()).toBeNull();
    expect(container.querySelector('[data-handle="se"]')).toBeTruthy();
    fireEvent.keyDown(el, { key: ' ' });
    expect(held()).toBeTruthy();
    expect(drawn.filter((source) => source === live())).toHaveLength(2);
    fireEvent.keyDown(el, { key: ' ' });
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(shots[0][3]).toBeNull();                                                  // live: what the window shows now
  });

  it('a video is chosen on the live picture', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    await picker(container);
    expect(held()).toBeNull();
    expect(screen.queryByRole('button', { name: /Canlı izle|Kareyi dondur/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Görüntü/ }));
    expect(held()).toBeTruthy();
  });

  const resizeTo = async (width, height, streamW, streamH) => {
    Element.prototype.getBoundingClientRect.mockReturnValue({ ...BOX, width, height, right: width, bottom: height });
    if (streamW) { live().width = streamW; live().height = streamH; }
    await act(async () => { window.dispatchEvent(new Event('resize')); });
  };

  it('the window is resized: the selection stays and scales with the picture', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    drag(await picker(container), [100, 100], [200, 300]);
    await resizeTo(800, 400, 1600, 800);                                             // wider, lower, and from portrait to landscape
    const box = container.querySelector('[data-handle="se"]').parentElement.style;
    expect([box.left, box.top, box.width, box.height]).toEqual(['200px', '50px', '200px', '100px']);
    expect(screen.getByText('400 × 200')).toBeTruthy();
    await resizeTo(400, 800, 800, 1600);
    expect(screen.getByText('200 × 400')).toBeTruthy();                              // and back to what it was
  });

  it('a held picture keeps its own pixels when the window\'s stream changes size', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    drag(await picker(container), [100, 100], [200, 300]);
    await resizeTo(800, 400, 1600, 800);
    fireEvent.click(screen.getByRole('button', { name: /Çek/ }));
    expect(shots[0][2]).toEqual({ x: 200, y: 200, w: 200, h: 400 });
  });

  it('a stream that is gone for a moment does not take the selection with it', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    drag(await picker(container), [100, 100], [200, 300]);
    await resizeTo(400, 800, 0, 0);
    expect(container.querySelector('[data-handle="se"]')).toBeTruthy();
    await resizeTo(400, 800, 800, 1600);
    expect(screen.getByText('200 × 400')).toBeTruthy();
  });
});

describe('Esc', () => {
  it('steps back one level at a time: the rectangle first, then the mode', async () => {
    const { container } = mount();
    act(() => openArea('w1', 'WhatsApp', 'video'));
    drag(await picker(container), [100, 100], [220, 260]);
    await waitFor(() => expect(container.querySelector('[data-handle="se"]')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('[data-handle="se"]')).toBeNull());
    expect(useCaptureStore.getState().area).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useCaptureStore.getState().area).toBeNull();
  });

  it('leaves nothing behind when the layer is gone', async () => {
    const { container, unmount } = mount();
    act(() => openArea('w1', 'WhatsApp', 'image'));
    await picker(container);
    unmount();
    expect(escapeStackDepth()).toBe(0);
  });
});

describe('the shelf', () => {
  it('shows what was captured, with a way to close it', async () => {
    mount();
    act(() => showShelf({ winId: 'w1', kind: 'image', title: 'WhatsApp', path: 'C:\\Pictures\\OpenDeX\\WhatsApp 1.png', copied: true }));
    expect(await screen.findByText('Panoya kopyalandı')).toBeTruthy();
    expect(screen.getByText('WhatsApp 1.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(useCaptureStore.getState().shelf).toBeNull());
  });

  it('says a video has no sound when it has none, and how long it is', async () => {
    mount();
    act(() => showShelf({ winId: 'w1', kind: 'video', title: 'x', path: 'D:\\Clips\\a.mp4', silent: true, seconds: 75 }));
    expect(await screen.findByText('Video kaydedildi, sessiz')).toBeTruthy();
    expect(screen.getByText('a.mp4 · 1:15')).toBeTruthy();
  });

  it('belongs to its window', async () => {
    mount();
    act(() => showShelf({ winId: 'other', kind: 'image', title: 'x', path: 'a.png' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByTestId('capture-shelf')).toBeNull();
  });
});
