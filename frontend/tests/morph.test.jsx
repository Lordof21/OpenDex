// The panels' one transition (ui/Morph.jsx): which pages are on the stage, and that both ends of the way move together.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MorphStage, nextLayers } from '../src/ui/Morph.jsx';

const keys = (layers) => layers.map((layer) => (layer.closing ? `-${layer.key}` : layer.key));
const walk = (...views) => views.reduce((layers, view) => nextLayers(layers, view), []);

describe('which pages are on the stage', () => {
  it('a page opens over the first one, a page of a page over that one, and back is one at a time', () => {
    expect(keys(walk('settings'))).toEqual(['settings']);
    expect(keys(walk('settings', 'footprint'))).toEqual(['settings', 'footprint']);
    expect(keys(walk('settings', 'footprint', 'settings'))).toEqual(['settings', '-footprint']);
    expect(keys(walk('settings', null))).toEqual(['-settings']);
  });

  it('from two pages deep straight to the first screen: only the top one closes', () => {
    expect(keys(walk('settings', 'footprint', null))).toEqual(['-footprint']);
  });

  it('the page that is closing is asked for again: it turns round, it is not built twice', () => {
    expect(keys(walk('wifi', null, 'wifi'))).toEqual(['wifi']);
  });

  it('another page while one closes comes over it; nothing changes when nothing is asked', () => {
    const layers = walk('wifi', null, 'battery');
    expect(keys(layers)).toEqual(['-wifi', 'battery']);
    expect(nextLayers(layers, 'battery')).toBe(layers);
  });
});

const Stage = ({ view }) => (
  <MorphStage view={view} base={<button type="button" data-morph="wifi"><span data-fly="title">Wi-Fi</span></button>}>
    {(name) => <section aria-label={name}><h2 data-fly="title">Wi-Fi</h2><p data-morph-fade>ağlar</p></section>}
  </MorphStage>
);

describe('without a layout there is no motion', () => {
  afterEach(cleanup);
  it('the page is there at once, the first screen is out of reach, and comes back whole', () => {
    const { rerender } = render(<Stage view={null} />);
    rerender(<Stage view="wifi" />);
    expect(screen.getByRole('region', { name: 'wifi' })).toBeVisible();
    const below = document.querySelector('[data-morph="wifi"]');
    expect(below).not.toBeVisible();
    expect(below.closest('[inert]')).not.toBeNull();
    rerender(<Stage view={null} />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(below).toBeVisible();
    expect(below.closest('[inert]')).toBeNull();
  });
});

describe('the way there and back', () => {
  let frames;
  // framer-motion keeps the real clock it was loaded with: these few run in real time.
  const run = (ms) => act(() => new Promise((resolve) => { setTimeout(resolve, ms); }));

  beforeEach(() => {
    frames = [];
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(580);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      const pressed = this.closest('[data-morph]');
      const [x, y, width, height] = pressed ? [12, 52, 184, 70] : [0, 0, 400, 580];
      return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens from what was pressed; the screen below steps back meanwhile and is never gone before the page covers it', async () => {
    const { rerender } = render(<Stage view={null} />);
    rerender(<Stage view="wifi" />);
    const sheet = document.querySelector('[data-morph-page="wifi"]');
    const under = sheet.previousElementSibling.firstElementChild;
    expect(sheet.style.clipPath).toMatch(/^inset\(52px 204px 458px 12px/);
    for (let i = 0; i < 150 && !under.style.visibility; i += 1) {
      frames.push([Number(under.style.opacity || 1), sheet.style.clipPath]);
      await run(8);
    }
    expect(frames.length).toBeGreaterThan(5);
    // While the window is still small the screen below is there; it is gone only once the page covers nearly all of it.
    const gone = frames.find(([opacity]) => opacity < 0.05);
    if (gone) expect(parseFloat(gone[1].match(/px (\S+)px/)[1])).toBeLessThan(204 * 0.4);
    expect(new Set(frames.map(([, clip]) => clip)).size).toBeGreaterThan(5);
    // At rest nothing of the way is left behind.
    expect(under.style.visibility).toBe('hidden');
    expect([sheet.style.clipPath, sheet.style.opacity, sheet.style.willChange]).toEqual(['', '', '']);
  });

  it('back is the same way; pressed again half way it goes on from where it is', async () => {
    const { rerender } = render(<Stage view={null} />);
    rerender(<Stage view="wifi" />);
    await run(900);
    rerender(<Stage view={null} />);
    const sheet = document.querySelector('[data-morph-page="wifi"]');
    const under = sheet.previousElementSibling.firstElementChild;
    expect(under.style.visibility).toBe('');
    await run(80);
    const top = () => parseFloat(sheet.style.clipPath.slice('inset('.length));
    const half = top();
    expect(half).toBeGreaterThan(0);
    rerender(<Stage view="wifi" />);
    expect(sheet.style.clipPath).toMatch(/^inset/);          // on its way, not started over at either end
    expect(top()).toBeGreaterThan(0);
    expect(top()).toBeLessThan(52);
    await run(900);
    expect(document.querySelector('[data-morph-page="wifi"]')).toBe(sheet);
    rerender(<Stage view={null} />);
    await run(900);
    expect(document.querySelector('[data-morph-page]')).toBeNull();
  });
});
