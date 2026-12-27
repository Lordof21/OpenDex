// The window Hub in windows of every shape: everything under group names where there is room; else two rows that never wrap or scroll,
// with what does not fit behind the row's last slot.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { HUB_LIST_WIDTH, HUB_WIDE_WIDTH, HUB_WIDTH, hubLayout, pagesOf } from '../src/window/titlebar/hubLayout.js';
import { HubPanel } from '../src/window/titlebar/HubPanel.jsx';

describe('hubLayout', () => {
  it.each([
    ['not measured yet', null, { mode: 'list', width: HUB_LIST_WIDTH, side: false, tight: false, band: true, names: true }],
    ['a window with no size (hidden)', { width: 0, height: 0 }, { width: HUB_LIST_WIDTH, band: true, names: true }],
    ['a tall window: a line for each thing', { width: 1200, height: 900 }, { mode: 'list', width: HUB_LIST_WIDTH, side: false, band: true, names: true }],
    ['wide but not tall: groups side by side', { width: 900, height: 420 }, { mode: 'wide', width: HUB_WIDTH, actionSlots: 7, settingSlots: 5 }],
    ['tall enough now that the picture settings share a line', { width: 900, height: 574 }, { mode: 'list' }],
    ['narrow and tall', { width: 300, height: 700 }, { mode: 'list', width: 284 }],
    ['narrow and short: fewer slots', { width: 260, height: 300 }, { mode: 'compact', width: 244, band: true, names: true, actionSlots: 4, settingSlots: 3 }],
    ['short: the name band goes first', { width: 608, height: 200 }, { mode: 'compact', side: false, band: false, names: true }],
    ['wide and very short: both rows on one line', { width: 900, height: 120 }, { width: HUB_WIDE_WIDTH, side: true, tight: true, band: false, names: false }],
    ['small both ways', { width: 320, height: 140 }, { side: false, tight: true, band: false, names: false }],
  ])('%s', (_name, box, expected) => {
    expect(hubLayout(box)).toMatchObject(expected);
  });

  it('is never wider than the window', () => {
    for (let width = 150; width < 900; width += 10) expect(hubLayout({ width, height: 400 }).width).toBeLessThanOrEqual(width - 16);
  });
});

describe('pagesOf', () => {
  it('one page when everything fits', () => expect(pagesOf([1, 2, 3], 3)).toEqual([[1, 2, 3]]));
  it('otherwise every page leaves a slot for the button that turns it', () => expect(pagesOf([1, 2, 3, 4, 5], 3)).toEqual([[1, 2], [3, 4], [5]]));
});

describe('HubPanel in its window', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const nothing = () => {};
  const PAD = { choice: 'auto', options: ['auto', 'native', 'touch', 'off'].map((value) => ({ value, label: value })), now: 'Gerçek kol', hint: 'Xbox', virtual: false, onChoice: nothing, onVirtual: nothing };
  const open = (width, height, props = {}) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
    return render(
      <HubPanel
        title="YouTube"
        metrics="800×600"
        onFitMode={nothing}
        onDynamicDp={nothing}
        onHeaderMode={nothing}
        onPrelanding={nothing}
        onPip={nothing}
        onSend={nothing}
        onDisplayLock={nothing}
        onRestartApp={nothing}
        capture={{ winId: 'w', onShot: nothing, onArea: nothing, onRecord: nothing }}
        {...props}
      />,
    );
  };

  it('with room everything is in sight, under the name of its group', () => {
    open(900, 420, { onKeymap: nothing, onReloadPage: nothing, pad: PAD });
    const inGroup = (name) => within(screen.getByRole('region', { name })).getAllByRole('button').map((b) => b.dataset.testid);
    expect(inGroup('Oyun ve tuşlar')).toEqual(['hub-keymap', 'hub-pad']);
    expect(inGroup('Yakala')).toEqual(['hub-shot', 'hub-area', 'hub-record']);
    expect(inGroup('Pencere')).toEqual(['hub-fullscreen', 'hub-pip', 'hub-top', 'hub-lock']);
    expect(inGroup('Görüntü, Telefona aktarım')).toEqual(['hub-fit', 'hub-dynamic-dp', 'hub-header', 'hub-prelanding']);
    expect(inGroup('Uygulama')).toEqual(['hub-reload', 'hub-send', 'hub-restart']);
    expect(screen.queryByTestId('hub-more')).toBeNull();
  });

  it('an open setting says what it is for, in the place of the group names', async () => {
    open(900, 420);
    for (const [id, about] of [['hub-fit', /otursun/], ['hub-dynamic-dp', /pencereye göre/], ['hub-header', /Üst çubuk/], ['hub-prelanding', /telefon boyutuna/]]) {
      expect(screen.getByTestId(id).title).toMatch(about);
      fireEvent.click(screen.getByTestId(id));
      expect(screen.getByTestId('hub-about')).toHaveTextContent(about);
      fireEvent.click(screen.getByTestId('hub-fold'));
      await waitFor(() => expect(screen.queryByTestId(`${id}-choices`)).toBeNull());
      expect(screen.queryByTestId('hub-about')).toBeNull();
    }
  });

  it('a tall window: full names; the picture settings share one line, a setting alone in its group says on its line what it is for', () => {
    open(900, 900, { onKeymap: nothing });
    expect(screen.getByTestId('hub-restart')).toHaveTextContent('Uygulamayı yeniden başlat');
    expect(screen.getByTestId('hub-shot')).toHaveTextContent('Ekran görüntüsü');
    expect(within(screen.getByTestId('hub-settings')).getAllByRole('button').map((b) => b.dataset.testid)).toEqual(['hub-fit', 'hub-dynamic-dp', 'hub-header']);
    expect(screen.getByTestId('hub-fit')).toHaveTextContent(/^ÖlçekSığdır$/);
    expect(screen.getByTestId('hub-prelanding')).toHaveTextContent(/Ön-iniş.*telefon boyutuna/);
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(
      ['Oyun ve tuşlar', 'Yakala', 'Pencere', 'Görüntü', 'Telefona aktarım', 'Uygulama']);
  });

  it('tall: a picture setting unfolds over the shared line and says what it is for; one alone on its line folds by its name; one is open at a time', async () => {
    const onFitMode = vi.fn();
    open(900, 900, { onFitMode });
    fireEvent.click(screen.getByTestId('hub-fit'));
    expect(screen.getByTestId('hub-about')).toHaveTextContent(/otursun/);
    fireEvent.click(within(screen.getByTestId('hub-fit-choices')).getByRole('radio', { name: 'Kırp' }));
    expect(onFitMode).toHaveBeenCalledWith('cover');
    fireEvent.click(screen.getByTestId('hub-prelanding'));
    await waitFor(() => expect(screen.queryByTestId('hub-fit-choices')).toBeNull());
    expect(screen.queryByTestId('hub-about')).toBeNull();
    fireEvent.click(screen.getByTestId('hub-prelanding'));
    expect(screen.queryByTestId('hub-prelanding-choices')).toBeNull();
  });

  it.each([[900, 900], [900, 420]])('the controller has its own line under the key layout, with its four ways and the drawn one (%i × %i)', (width, height) => {
    const pad = { ...PAD, onChoice: vi.fn(), onVirtual: vi.fn() };
    open(width, height, { onKeymap: nothing, pad });
    expect(screen.getByTestId('hub-pad')).toHaveTextContent(/Oyun kolu.*Xbox.*Gerçek kol/);
    fireEvent.click(screen.getByTestId('hub-pad'));
    expect(screen.queryByTestId('hub-about')).toBeNull();                        // the picture settings stay as they are
    fireEvent.click(within(screen.getByTestId('hub-pad-choices')).getByRole('radio', { name: 'touch' }));
    expect(pad.onChoice).toHaveBeenCalledWith('touch');
    fireEvent.click(screen.getByTestId('hub-virtual-pad'));
    expect(pad.onVirtual).toHaveBeenCalledTimes(1);
  });

  it('short: what does not fit is one click away, in the same row, and back again', () => {
    const onRestartApp = vi.fn();
    open(900, 290, { onRestartApp });
    expect(screen.queryByTestId('hub-restart')).toBeNull();
    fireEvent.click(screen.getByTestId('hub-more'));
    expect(screen.queryByTestId('hub-shot')).toBeNull();
    fireEvent.click(screen.getByTestId('hub-restart'));
    expect(onRestartApp).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('hub-more'));
    expect(screen.getByTestId('hub-shot')).toBeTruthy();
  });

  it('every action and every setting can be reached in a very narrow window', () => {
    open(200, 240);
    const seen = new Set();
    for (let i = 0; i < 12; i += 1) {
      for (const row of ['hub-actions', 'hub-settings']) for (const b of within(screen.getByTestId(row)).getAllByRole('button')) seen.add(b.dataset.testid);
      fireEvent.click(screen.getByTestId('hub-more'));
      fireEvent.click(screen.getByTestId('hub-settings-more'));
    }
    for (const id of ['hub-shot', 'hub-area', 'hub-record', 'hub-fullscreen', 'hub-pip', 'hub-top', 'hub-lock', 'hub-send', 'hub-restart',
      'hub-fit', 'hub-dynamic-dp', 'hub-header', 'hub-prelanding']) expect([...seen]).toContain(id);
  });

  it('side by side: pressing a setting turns the row into its choices, and "back" folds them away', async () => {
    const onFitMode = vi.fn();
    open(900, 420, { onFitMode, fitMode: 'auto', fitAuto: 'fit' });
    expect(screen.getByTestId('hub-fit')).toHaveTextContent('Sığdır');
    fireEvent.click(screen.getByTestId('hub-fit'));
    const choices = screen.getByTestId('hub-fit-choices');
    expect(within(choices).getAllByRole('radio')).toHaveLength(4);
    expect(screen.getByTestId('hub-band')).toHaveTextContent('Ölçek');
    expect(screen.getByTestId('hub-hint')).toHaveTextContent('→ Sığdır');
    fireEvent.click(within(choices).getByRole('radio', { name: 'Kırp' }));
    expect(onFitMode).toHaveBeenCalledWith('cover');
    fireEvent.click(screen.getByTestId('hub-fold'));
    await waitFor(() => expect(screen.queryByTestId('hub-fit-choices')).toBeNull());
    expect(screen.getByTestId('hub-metrics')).toHaveTextContent('800×600');
  });

  it('the choices go on two lines only where they could not be read on one', () => {
    open(180, 300);
    fireEvent.click(screen.getByTestId('hub-fit'));
    expect(screen.getByRole('radiogroup').style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
    cleanup();
    open(900, 900);
    fireEvent.click(screen.getByTestId('hub-fit'));
    expect(screen.getByRole('radiogroup').style.gridTemplateColumns).toBe('');
  });

  it('short: the page an app shows is offered first', () => {
    open(900, 290, { onOpenOnPc: nothing });
    expect(within(screen.getByTestId('hub-actions')).getAllByRole('button')[0].dataset.testid).toBe('hub-open-pc');
  });

  it('the crop Hub has only what a crop window can do', () => {
    open(900, 900, { variant: 'workspace-crop' });
    expect(screen.queryByTestId('hub-fit')).toBeNull();
    expect(screen.getByTestId('hub-header')).toBeTruthy();
    expect(screen.queryByTestId('hub-pip')).toBeNull();
  });

  it('the caller still gets the panel element (outside-click closing needs it)', () => {
    const panelRef = { current: null };
    open(900, 900, { panelRef });
    expect(panelRef.current).toBe(screen.getByRole('dialog'));
  });
});
