// Düzenleyici ve oyun içi rozetler (docs/design/KEYMAPPER.md): tek gövde, dokunulan noktanın paneli, klavye ve kol için tek dinleme, sürükle/yapış,
// kısayollar, geri al, deneme, şablon, aktarma, çakışma ve kaplamanın videonun GERÇEK dikdörtgenine oturması.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import KeymapperOverlay from '../src/keymapper/KeymapperOverlay.jsx';
import { DEFAULT_MOUSE_PREFS, DEFAULT_UI_PREFS, useKeymapStore } from '../src/keymapper/keymapStore.js';
import { handleKeymapperInput, releaseKeymapperInput } from '../src/keymapper/keymapperEngine.js';
import { fitRect } from '../src/keymapper/model.js';
import { edgeFor, restingEdge } from '../src/keymapper/editor/Capsule.jsx';
import { REST } from '../src/gamepad/padModel.js';
import { drive, usePadStore } from '../src/gamepad/padSource.js';

const PKG = 'com.game';
const WIN = { id: 'w1', package: PKG, deviceW: 1000, deviceH: 500 };
const FIRE = { id: 'fire', type: 'tap', key: 'f', label: 'Ateş', rx: 0.5, ry: 0.5 };
const nodes = () => useKeymapStore.getState().presets[PKG] || [];
const byId = (id) => nodes().find((n) => n.id === id);

const renderEditor = (props = {}) => {
  const onClose = vi.fn();
  const view = render(<KeymapperOverlay win={WIN} isEditing onCloseEdit={onClose} {...props} />);
  return { ...view, onClose };
};
const node = (id) => document.querySelector(`[data-node-id="${id}"]`);
const select = (id) => fireEvent.pointerDown(node(id), { button: 0 });
const press = (key, init = {}) => fireEvent.keyDown(window, { key, ...init });
const frameWithRect = (width = 1000, height = 500) => {
  const frame = screen.getByTestId('keymap-frame');
  frame.getBoundingClientRect = () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0 });
  return frame;
};

beforeEach(() => {
  localStorage.clear();
  drive(REST);
  usePadStore.setState({ connected: null, virtual: false, hand: 'keys', answer: null });
  releaseKeymapperInput(WIN.id, { up() {} });
  useKeymapStore.setState({
    presets: { [PKG]: [{ ...FIRE }] },
    layoutOff: {},
    padChoice: {},
    windowOwned: {},
    userTemplates: [],
    history: {},
    prefs: { ...DEFAULT_MOUSE_PREFS },
    uiPrefs: { ...DEFAULT_UI_PREFS, snap: false },
    editWindowId: null,
    livePlayWindowId: null,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
// What fades out is still in the page for a moment, but `inert`.
const here = (selector) => [...document.querySelectorAll(selector)].find((el) => !el.closest('[inert]')) ?? null;
const input = (side) => here(`[data-input="${side}"]`);
const pad = (button) => act(() => { drive({ ...REST, b: 1 << button }); drive(REST); });
const more = (page) => {
  click('Daha fazla');
  if (page) fireEvent.click(screen.getByRole('tab', { name: page }));
};
const details = () => click('Ayrıntılar');

describe('Düzenleyici tek gövdedir', () => {
  it('kapsülde eklenebilenler durur; noktaya basınca aynı gövde onun paneli olur, "Geri" geri getirir', () => {
    renderEditor();
    expect(screen.getAllByTestId('keymap-capsule')).toHaveLength(1);
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    select('fire');
    expect(screen.getAllByTestId('keymap-capsule')).toHaveLength(1);
    expect(here('[data-testid="node-panel"]')).toBeInTheDocument();
    click('Geri');
    expect(screen.queryByTestId('hit-readout')).toBeNull();
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
  });

  it('boş yere basmak da paneli kapatır; Esc önce paneli, sonra düzenleyiciyi kapatır', () => {
    const { onClose } = renderEditor();
    select('fire');
    fireEvent.pointerDown(screen.getByTestId('keymap-frame'), { button: 0 });
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    select('fire');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('panel ait olduğu noktayı örtecekse üst kenara geçer', () => {
    const box = { w: 1000, h: 700 };
    expect(edgeFor({ box, point: { x: 500, y: 650 }, height: 260 })).toBe('top');
    expect(edgeFor({ box, point: { x: 500, y: 200 }, height: 260 })).toBe('bottom');
    expect(edgeFor({ box, point: { x: 940, y: 650 }, height: 260 })).toBe('bottom');      // yanında duruyor
    expect(edgeFor({ box: { w: 1000, h: 300 }, point: { x: 500, y: 200 }, height: 260 })).toBe('bottom');   // iki yer de örter: yerinde kalır
    expect(edgeFor({ box, point: null, height: 260, from: 'top' })).toBe('top');             // kapsül neredeyse oradan büyür
    expect(edgeFor({ box, point: { x: 500, y: 100 }, height: 260, from: 'top' })).toBe('bottom');
  });

  it('dururken altında daha az nokta olan kenardadır', () => {
    const at = (points) => restingEdge({ box: { w: 1000, h: 700 }, points, size: { w: 500, h: 48 } });
    expect(at([])).toBe('bottom');
    expect(at([{ x: 450, y: 660 }])).toBe('top');
    expect(at([{ x: 450, y: 660 }, { x: 500, y: 30 }])).toBe('bottom');
    expect(at([{ x: 60, y: 660 }])).toBe('bottom');                       // yanında duruyor
  });

  it('boş düzende tek öneri vardır: şablon seç', () => {
    useKeymapStore.setState({ presets: { [PKG]: [] } });
    renderEditor();
    expect(within(screen.getByTestId('keymap-empty')).getAllByRole('button')).toHaveLength(1);
    click('Şablon seç');
    expect(screen.getByText('MOBA')).toBeInTheDocument();
  });

  it('hareket ve bakış birer tanedir: ikinci basış yenisini eklemez, olanı açar; boş çubukları alırlar', () => {
    renderEditor();
    for (let i = 0; i < 2; i += 1) {
      click('Joystick ekle');
      click('Geri');
      click('Bakış alanı ekle');
      click('Geri');
    }
    expect(nodes().map((n) => [n.type, n.pad])).toEqual([['tap', null], ['dpad', 'left'], ['look', 'right']]);
  });

  it('yeni noktalar üst üste binmez', () => {
    renderEditor();
    for (const key of ['g', 'h', 'i']) {
      click('Tuş ekle');
      press(key);
      click('Geri');
    }
    const taps = nodes();
    expect(taps).toHaveLength(4);
    for (let a = 0; a < taps.length; a++) {
      for (let b = a + 1; b < taps.length; b++) expect(Math.hypot((taps[a].rx - taps[b].rx) * 1.78, taps[a].ry - taps[b].ry)).toBeGreaterThanOrEqual(0.1);
    }
  });

  it('düzenleyicide düz title kalmadı, simgelerin adı vardır', () => {
    const { container } = renderEditor();
    for (const button of container.querySelectorAll('button')) expect(button.getAttribute('aria-label') || button.textContent).toBeTruthy();
    select('fire');
    expect(container.querySelectorAll('[title]')).toHaveLength(0);
  });
});

describe('Tek dinleme: klavye, fare ve kol', () => {
  it('yeni nokta hemen dinler; tuş ve kol art arda basılır, ikisi de aynı noktaya yazılır', () => {
    renderEditor();
    click('Tuş ekle');
    expect(screen.getByRole('status')).toHaveTextContent(/Tuşa ya da kola bas/);
    press('g');
    expect(nodes()[1]).toMatchObject({ key: 'g', pad: null });
    expect(screen.getByRole('status')).toBeInTheDocument();      // kolu hâlâ bekliyor
    pad(0);
    expect(nodes()[1]).toMatchObject({ key: 'g', pad: 'PadA' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('hangi girişe basıldığı önemli değildir: klavye girişine basıp kola basmak kol girişini doldurur', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    pad(3);
    expect(byId('fire')).toMatchObject({ key: 'f', pad: 'PadY' });
  });

  it('kol beklenirken tuş yazıldıktan sonra kısayollar yine çalışır', () => {
    renderEditor();
    click('Tuş ekle');
    press('g');
    const before = nodes()[1].rx;
    press('ArrowRight');
    expect(nodes()[1].rx).toBeGreaterThan(before);
  });

  it('Ctrl atanamaz: söyler ve beklemeyi sürdürür; ok tuşu atanabilir, noktayı kaydırmaz', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    press('Control', { ctrlKey: true });
    expect(screen.getByRole('status')).toHaveTextContent(/atanamaz/);
    press('ArrowRight');
    expect(byId('fire')).toMatchObject({ key: 'ArrowRight', rx: 0.5 });
  });

  it('Esc yalnız dinlemeyi bitirir; panel ve düzenleyici açık kalır', () => {
    const { onClose } = renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(here('[data-testid="input-page"]')).toBeNull();
    expect(here('[data-testid="node-panel"]')).toBeInTheDocument();
    expect(byId('fire').key).toBe('f');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('fare düğmesi ve tekerlek görüntünün boş yerinde atanır; panele ya da noktaya basmak atama değildir', () => {
    renderEditor();
    click('Tuş ekle');
    fireEvent.pointerDown(here('[data-testid="node-panel"]'), { button: 0 });
    expect(nodes()[1].key).toBe('');
    fireEvent.pointerDown(document.querySelector(`[data-node-id="${nodes()[1].id}"]`), { button: 0 });
    fireEvent.pointerUp(window);
    expect(nodes()[1].key).toBe('');
    fireEvent.pointerDown(screen.getByTestId('keymap-frame'), { button: 2 });
    expect(nodes()[1].key).toBe('MouseRight');
    fireEvent.click(input('key'));
    fireEvent.wheel(screen.getByTestId('keymap-frame'), { deltaY: -120 });
    expect(nodes()[1].key).toBe('WheelUp');
  });

  it('sol tık atama değildir: boş yere basan geri dönmek ister', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    fireEvent.pointerDown(screen.getByTestId('keymap-frame'), { button: 0 });
    expect(byId('fire').key).toBe('f');
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
  });

  it('girişin sayfası neyi değiştirdiğini ve şimdikini yazar; geri düğmesi noktaya döner, bir şey değişmez', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    expect(screen.getByRole('heading', { name: 'Klavye, fare' })).toBeInTheDocument();
    expect(screen.getByTestId('input-now')).toHaveTextContent('F');
    expect(here('[data-testid="node-panel"]')).toBeNull();
    click('Geri');
    expect(here('[data-testid="node-panel"]')).toBeInTheDocument();
    expect(byId('fire').key).toBe('f');
    press('ArrowRight');
    expect(byId('fire').rx).toBeGreaterThan(0.5);          // artık dinlemiyor
  });

  it('düzen panelinin de geri düğmesi vardır', () => {
    renderEditor();
    more('Görüntü');
    click('Geri');
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
  });

  it('girişe basmak listesini de açar: tuşu elinde olmayan tıklar; "kaldır" girişi boşaltır', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('key'));
    fireEvent.click(here('[data-testid="key-picker"]').querySelector('[data-key="ı"]'));
    expect(byId('fire').key).toBe('ı');
    expect(here('[data-testid="key-picker"]')).toBeNull();
    fireEvent.click(input('pad'));
    fireEvent.click(here('[data-testid="pad-picker"]').querySelector('[data-key="PadRT"]'));
    expect(byId('fire').pad).toBe('PadRT');
    fireEvent.click(input('key'));
    click('Tuşu kaldır');
    expect(byId('fire')).toMatchObject({ key: '', pad: 'PadRT' });         // yalnız kolla basılan nokta
    expect(input('pad')).toHaveAccessibleName('Oyun kolu: RT');
  });

  it('sistemin kendi düğmesi (Xbox / PS) atanamaz', () => {
    renderEditor();
    select('fire');
    fireEvent.click(input('pad'));
    pad(16);
    expect(byId('fire').pad).toBeFalsy();
    expect(here('[data-testid="pad-picker"]').querySelector('[data-key="PadGuide"]')).toBeNull();
  });

  it('yavaş yürü yalnız klavye tuşudur: kol ve fare atanmaz', () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ id: 'j', type: 'dpad', rx: 0.2, ry: 0.7 }] } });
    renderEditor();
    select('j');
    fireEvent.pointerUp(window);
    expect(screen.queryByText('Yürüyüş oranı')).toBeNull();
    fireEvent.click(input('key'));
    expect(here('[data-testid="key-picker"]').querySelector('[data-key="MouseLeft"]')).toBeNull();
    fireEvent.wheel(document.body, { deltaY: -120 });
    press('Shift');
    expect(byId('j').walkKey).toBe('Shift');
    expect(screen.getByText('Yürüyüş oranı')).toBeInTheDocument();
  });
});

describe('Noktanın paneli', () => {
  it('konum yüzdeyle girilir, vuruş noktası telefon pikselinde okunur; geçersiz giriş uygulanmaz', () => {
    renderEditor();
    select('fire');
    details();
    expect(screen.getByTestId('hit-readout')).toHaveTextContent('500 × 250 px');
    const x = screen.getByRole('textbox', { name: 'X' });
    for (const [typed, want] of [['30', 0.3], ['abc', 0.3], ['500', 0.98]]) {
      fireEvent.change(x, { target: { value: typed } });
      fireEvent.blur(x);
      expect(byId('fire').rx).toBe(want);
    }
  });

  it('davranış ve ad yazılır; ne yaptığı altında yazar', () => {
    renderEditor();
    select('fire');
    expect(screen.getByTestId('mode-help')).toHaveTextContent(/Bastığın sürece/);
    fireEvent.click(screen.getByRole('radio', { name: /Bas-aç/ }));
    expect(byId('fire').mode).toBe('toggle');
    expect(screen.getByTestId('mode-help')).toHaveTextContent(/ikinci basış bırakır/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Etiket' }), { target: { value: 'Koş' } });
    expect(byId('fire').label).toBe('Koş');
  });

  it('hareket ve bakış: klavye şeması, kolun çubuğu, hız ve ters eksen', () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ id: 'j', type: 'dpad', rx: 0.2, ry: 0.7 }, { id: 'l', type: 'look', rx: 0.7, ry: 0.5 }] } });
    renderEditor();
    select('j');
    fireEvent.click(screen.getByRole('radio', { name: 'ESDF' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Sol çubuk' }));
    expect(byId('j')).toMatchObject({ scheme: 'esdf', pad: 'left' });
    select('l');
    fireEvent.click(screen.getByRole('radio', { name: 'Sağ çubuk' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Fareyle bakış' }));
    details();
    fireEvent.click(screen.getByRole('switch', { name: 'Dikey ekseni ters çevir' }));
    expect(byId('l')).toMatchObject({ pad: 'right', invertY: true });
    expect(useKeymapStore.getState().prefs.mouseLook).toBe(false);
  });

  it('kapatılan nokta düzende kalır, soluk görünür, oyunda çizilmez', () => {
    const { unmount } = renderEditor();
    select('fire');
    details();
    fireEvent.click(screen.getByRole('switch', { name: 'Etkin' }));
    expect(byId('fire').enabled).toBe(false);
    expect(node('fire').className).toContain('grayscale');
    unmount();
    render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(node('fire')).toBeNull();
  });
});

describe('Çakışma', () => {
  it('panel öteki noktayı adıyla söyler, basınca ona götürür; tuş değişince uyarı kalkar', async () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE }, { ...FIRE, id: 'dup', label: 'Koş', rx: 0.7 }] } });
    renderEditor();
    expect(screen.getAllByRole('img', { name: /Aynı tuş/ })).toHaveLength(2);
    select('fire');
    const rival = document.querySelector('[data-rival="key"]');
    expect(rival).toHaveTextContent('“Koş”');
    fireEvent.click(rival);
    expect(screen.getByRole('textbox', { name: 'Etiket' })).toHaveValue('Koş');
    fireEvent.click(input('key'));
    press('h');
    expect(screen.queryAllByRole('img', { name: /Aynı tuş/ })).toHaveLength(0);
    await waitFor(() => expect(document.querySelector('[data-rival]')).toBeNull());
  });

  it('kolun düğmesi ve çubuğu da çakışır; bir tuş ile bir kol düğmesi çakışmaz', () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE, pad: 'PadA' }, { ...FIRE, id: 'b', key: 'a', pad: 'PadA', label: 'B', rx: 0.7 }] } });
    renderEditor();
    select('fire');
    expect(document.querySelector('[data-rival="pad"]')).toHaveTextContent('“B”');
    expect(document.querySelector('[data-rival="key"]')).toBeNull();
  });
});

describe('Dene', () => {
  it('tek kip: tuş ve fare gerçekten gider, kaplama tıklamayı geçirir; Esc yalnız denemeyi bitirir', () => {
    const { container, onClose } = renderEditor();
    fireEvent.click(screen.getByTestId('live-play-toggle'));
    expect(useKeymapStore.getState().livePlayWindowId).toBe(WIN.id);
    expect(container.querySelector('[data-keymap-overlay]').className).toContain('pointer-events-none');
    expect(screen.getByTestId('live-play-band')).toBeInTheDocument();
    press('Delete');
    expect(nodes()).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useKeymapStore.getState().livePlayWindowId).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('boş ya da kapalı düzende denenecek bir şey yoktur; düzenleyici kapanınca deneme de biter', () => {
    useKeymapStore.setState({ layoutOff: { [PKG]: true } });
    renderEditor();
    expect(screen.getByTestId('live-play-toggle')).toBeDisabled();
    useKeymapStore.getState().setEditWindowId(WIN.id);
    useKeymapStore.getState().setLivePlayWindowId(WIN.id);
    useKeymapStore.getState().setEditWindowId(null);
    expect(useKeymapStore.getState().livePlayWindowId).toBeNull();
  });
});

describe('⋯ düzenin tamamı', () => {
  it('şablon düzeni değiştirir, kol girişleriyle gelir; Ctrl+Z eskisini getirir', () => {
    renderEditor();
    more('Şablonlar');
    fireEvent.click(screen.getByText('Nişancı / Hayatta kalma'));
    expect(nodes().length).toBeGreaterThan(8);
    expect(nodes().find((n) => n.key === 'MouseLeft').pad).toBe('PadRT');
    press('z', { ctrlKey: true });
    expect(nodes().map((n) => n.id)).toEqual(['fire']);
  });

  it('kendi şablonu: kaydet, uygula, adını değiştir, iki adımda sil', () => {
    renderEditor();
    more('Şablonlar');
    const save = screen.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Şablon adı' }), { target: { value: 'Benim' } });
    fireEvent.click(save);
    expect(useKeymapStore.getState().userTemplates).toMatchObject([{ name: 'Benim' }]);
    click('Adını değiştir');
    const field = screen.getByDisplayValue('Benim');
    fireEvent.change(field, { target: { value: 'Yeni ad' } });
    fireEvent.blur(field);
    expect(useKeymapStore.getState().userTemplates[0].name).toBe('Yeni ad');
    act(() => useKeymapStore.setState({ presets: { [PKG]: [] } }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Yeni ad' })[0]);
    expect(nodes().map((n) => n.key)).toEqual(['f']);
    more('Şablonlar');
    click('Şablonu sil');
    expect(useKeymapStore.getState().userTemplates).toHaveLength(1);
    click('Silmek için tekrar tıkla');
    expect(useKeymapStore.getState().userTemplates).toHaveLength(0);
  });

  it('kol: yolu uygulamaya yazılır, boş girişler doldurulur, sanal kol açılır', () => {
    renderEditor();
    more('Oyun kolu');
    fireEvent.click(screen.getByRole('radio', { name: 'Dokunuş' }));
    expect(useKeymapStore.getState().padChoice).toEqual({ [PKG]: 'touch' });
    fireEvent.click(screen.getByTestId('fill-pad'));
    expect(byId('fire').pad).toBe('PadY');
    expect(screen.getByTestId('keymap-notice')).toHaveTextContent('1 noktaya kol düğmesi verildi');
    expect(screen.queryByTestId('fill-pad')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Sanal kol' }));
    expect(screen.getByTestId('virtual-pad')).toBeInTheDocument();
  });

  it('eski Android\'de "Gerçek kol" seçilemez', () => {
    usePadStore.setState({ answer: 'old_android' });
    renderEditor();
    more('Oyun kolu');
    expect(screen.getByRole('radio', { name: 'Gerçek kol' })).toBeDisabled();
  });

  it('düzeni kapat, pencereye özel yap, uygulamaya kaydet', () => {
    renderEditor();
    more('Düzen');
    fireEvent.click(screen.getByRole('switch', { name: 'Tuş düzeni etkin' }));
    expect(useKeymapStore.getState().layoutOff).toEqual({ [PKG]: true });
    expect(node('fire').className).toContain('grayscale');
    fireEvent.click(screen.getByRole('switch', { name: 'Tuş düzeni etkin' }));
    const own = () => screen.getByRole('switch', { name: 'Bu pencereye özel düzen' });
    fireEvent.click(own());
    expect(useKeymapStore.getState().windowOwned).toEqual({ w1: true });
    act(() => { useKeymapStore.getState().addNodeToPackage('win:w1', { type: 'tap', key: 'x' }); });
    expect(nodes()).toHaveLength(1);                              // uygulamanın düzeni değişmedi
    click('Uygulama düzeni olarak kaydet');
    expect(nodes().map((n) => n.key)).toEqual(expect.arrayContaining(['f', 'x']));
    fireEvent.click(own());
    expect(useKeymapStore.getState().presets['win:w1']).toBeUndefined();
  });

  it('dışa aktar panoya yazar; içe aktar geçersizi söyler, geçerliyi uygular', async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderEditor();
    more('Düzen');
    click(/Dışa aktar/);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(JSON.parse(writeText.mock.calls[0][0])).toMatchObject({ format: 'opendex-keymap', nodes: [expect.objectContaining({ id: 'fire' })] });
    click('İçe aktar');
    const box = await screen.findByRole('textbox', { name: 'Düzen metni' });
    const send = () => fireEvent.click(screen.getAllByRole('button', { name: 'İçe aktar' }).at(-1));
    fireEvent.change(box, { target: { value: 'saçma' } });
    send();
    expect(screen.getByRole('alert')).toHaveTextContent('Geçerli bir JSON değil');
    fireEvent.change(box, { target: { value: JSON.stringify([{ type: 'tap', key: 'q', rx: 0.2, ry: 0.2 }]) } });
    send();
    await waitFor(() => expect(nodes().map((n) => n.key)).toEqual(['q']));
  });

  it('başka uygulamadan kopyala; temizlemek iki adımdır ve geri alınır', async () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE }], 'com.other': [{ id: 'o', type: 'tap', key: 'x', rx: 0.4, ry: 0.4 }], 'com.empty': [] } });
    renderEditor();
    more('Düzen');
    click('Başka uygulamadan kopyala');
    expect(await screen.findByText('com.other')).toBeInTheDocument();
    expect(screen.queryByText('com.empty')).toBeNull();
    fireEvent.click(document.querySelector('[data-copy-from="com.other"]'));
    expect(nodes().map((n) => n.key)).toEqual(['x']);
    more('Düzen');
    click('Tüm tuşları temizle');
    expect(nodes()).toHaveLength(1);
    click('Emin misin? Tekrar tıkla');
    expect(nodes()).toHaveLength(0);
    press('z', { ctrlKey: true });
    expect(nodes()).toHaveLength(1);
  });
});

describe('Atölye — sürükle, yapış, boyutlandır', () => {
  it('sürükleme konumu günceller ve TEK geri alma adımı olur; tıklama (3 px altı) konumu bozmaz', () => {
    renderEditor();
    const frame = frameWithRect();
    fireEvent.pointerDown(node('fire'), { button: 0, clientX: 500, clientY: 250 });
    fireEvent.pointerMove(window, { clientX: 501, clientY: 251 });
    fireEvent.pointerUp(window);
    expect(byId('fire')).toMatchObject({ rx: 0.5, ry: 0.5 });
    expect(useKeymapStore.getState().history[PKG]).toBeUndefined();   // hiçbir şey yazılmadı

    fireEvent.pointerDown(node('fire'), { button: 0, clientX: 500, clientY: 250 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 100 });
    expect(frame).toBeTruthy();
    fireEvent.pointerUp(window);
    expect(byId('fire')).toMatchObject({ rx: 0.7, ry: 0.2 });
    expect(useKeymapStore.getState().history[PKG].past).toHaveLength(1);
  });

  it('düğümü tuttuğun noktadan sürüklersin: merkez imlece sıçramaz', () => {
    renderEditor();
    frameWithRect();
    fireEvent.pointerDown(node('fire'), { button: 0, clientX: 520, clientY: 260 });   // merkezin 20/10 px sağ-altından tuttu
    fireEvent.pointerMove(window, { clientX: 720, clientY: 160 });
    fireEvent.pointerUp(window);
    expect(byId('fire')).toMatchObject({ rx: 0.7, ry: 0.3 });   // 720-20 → 0,7 · 160-10 → 0,3
  });

  it('yapışma açıkken merkez çizgisine yapışır ve hiza çizgisi gösterilir; Alt basılıyken yapışmaz', () => {
    useKeymapStore.getState().setUiPrefs({ snap: true });
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE, rx: 0.3, ry: 0.3 }] } });
    renderEditor();
    frameWithRect();
    fireEvent.pointerDown(node('fire'), { button: 0, clientX: 300, clientY: 150 });
    fireEvent.pointerMove(window, { clientX: 503, clientY: 150 });
    expect(document.querySelector('[data-guide="x"]')).not.toBeNull();
    fireEvent.pointerUp(window);
    expect(byId('fire').rx).toBe(0.5);
    expect(document.querySelector('[data-guide="x"]')).toBeNull();

    fireEvent.pointerDown(node('fire'), { button: 0, clientX: 500, clientY: 150 });
    fireEvent.pointerMove(window, { clientX: 503, clientY: 150, altKey: true });
    fireEvent.pointerUp(window);
    expect(byId('fire').rx).toBeCloseTo(0.503, 3);
  });

  it('boyut tutamacı sürüklenince halka boyutu gerçek cihaz pikseline göre değişir ve sınırlanır', () => {
    renderEditor();
    frameWithRect();
    select('fire');
    fireEvent.pointerUp(window);   // seçmek için basış bir sürükleme jesti başlatır; gerçekte bırakış her zaman gelir
    const handle = document.querySelector('[data-resize-handle]');
    fireEvent.pointerDown(handle, { button: 0, clientX: 523, clientY: 250 });
    fireEvent.pointerMove(window, { clientX: 625, clientY: 250 });   // merkezden 125 px → 125 / 500 (kısa kenar) = 0,25 → üst sınır
    fireEvent.pointerUp(window);
    expect(byId('fire').size).toBe(0.12);

    fireEvent.pointerDown(document.querySelector('[data-resize-handle]'), { button: 0, clientX: 530, clientY: 250 });
    fireEvent.pointerMove(window, { clientX: 525, clientY: 250 });   // 25 px → 0,05
    fireEvent.pointerUp(window);
    expect(byId('fire').size).toBe(0.05);
  });
});

describe('Atölye — kısayollar ve geri al', () => {
  it('ok tuşları 0,5 % kaydırır, Shift ile 0,1 %; Del siler; Ctrl+D çoğaltır; Ctrl+Z/Y geri alır/yineler', () => {
    renderEditor();
    select('fire');
    press('ArrowRight');
    expect(byId('fire').rx).toBeCloseTo(0.505, 4);
    press('ArrowUp', { shiftKey: true });
    expect(byId('fire').ry).toBeCloseTo(0.499, 4);

    press('d', { ctrlKey: true });
    expect(nodes()).toHaveLength(2);
    press('Delete');
    expect(nodes()).toHaveLength(1);
    expect(byId('fire')).toBeDefined();

    press('z', { ctrlKey: true });   // silmeyi geri al
    expect(nodes()).toHaveLength(2);
    press('y', { ctrlKey: true });   // yinele
    expect(nodes()).toHaveLength(1);
    press('z', { ctrlKey: true, shiftKey: true });   // Ctrl+Shift+Z de geri alınanı yineler (önce geri al)
  });

  it('ardışık ok tuşu basışları tek geri alma adımıdır', () => {
    renderEditor();
    select('fire');
    for (let i = 0; i < 8; i++) press('ArrowLeft');
    expect(byId('fire').rx).toBeCloseTo(0.46, 3);
    press('z', { ctrlKey: true });
    expect(byId('fire').rx).toBe(0.5);
  });

  it('yazı alanındayken (X/Y, etiket) kısayollar çalışmaz: Delete düğümü silmez', () => {
    renderEditor();
    select('fire');
    const label = screen.getByRole('textbox', { name: 'Etiket' });
    label.focus();
    fireEvent.keyDown(label, { key: 'Delete' });
    fireEvent.keyDown(label, { key: 'ArrowRight' });
    expect(nodes()).toHaveLength(1);
    expect(byId('fire').rx).toBe(0.5);
  });

  it('araç çubuğundaki geri al / yinele düğmeleri geçmişe göre açılıp kapanır', () => {
    renderEditor();
    const undo = screen.getByRole('button', { name: 'Geri al (Ctrl+Z)' });
    expect(undo).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tuş ekle' }));
    press('g');
    fireEvent.click(screen.getByRole('button', { name: 'Geri' }));
    const back = () => fireEvent.click(screen.getByRole('button', { name: 'Geri al (Ctrl+Z)' }));
    back();
    back();
    expect(nodes()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Yinele (Ctrl+Y)' })).not.toBeDisabled();
  });
});

describe('Kaplama videonun gerçek dikdörtgenine oturur', () => {
  class FakeResizeObserver {
    constructor(callback) { this.callback = callback; }
    observe() { this.callback([{ contentRect: { width: 800, height: 450 } }]); }
    disconnect() {}
  }
  const frameBox = (container) => {
    const style = container.querySelector('[data-keymap-frame]').style;
    return { left: parseFloat(style.left), top: parseFloat(style.top), width: parseFloat(style.width), height: parseFloat(style.height) };
  };

  it('object-contain: portre cihaz yatay kutuda ortalanır (harf kutusu); düğümler bu dikdörtgenin yüzdesidir', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const win = { ...WIN, deviceW: 1220, deviceH: 2712 };
    const { container } = render(<KeymapperOverlay win={win} isEditing={false} fit={{ css: 'object-contain', zoom: 1 }} />);
    const want = fitRect(800, 450, 1220, 2712, 'object-contain', 1);
    const got = frameBox(container);
    expect(got.left).toBeCloseTo(want.left, 1);
    expect(got.width).toBeCloseTo(want.width, 1);
    expect(got.height).toBe(450);
    expect(got.left).toBeGreaterThan(250);   // kenarlarda boşluk var: kaplama kabın tamamına yaslanmaz
    expect(container.querySelector('[data-node-id="fire"]').style.left).toBe('50%');
  });

  it('object-fill kabın tamamıdır; yakınlaştırma çerçeveyi merkezden büyütür', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const fill = render(<KeymapperOverlay win={WIN} isEditing={false} fit={{ css: 'object-fill', zoom: 1 }} />);
    expect(frameBox(fill.container)).toEqual({ left: 0, top: 0, width: 800, height: 450 });
    fill.unmount();
    const zoomed = render(<KeymapperOverlay win={WIN} isEditing={false} fit={{ css: 'object-fill', zoom: 1.25 }} />);
    const box = frameBox(zoomed.container);
    expect(box.width).toBeCloseTo(1000, 1);
    expect(box.left).toBeCloseTo(-100, 1);
  });

  it('kutu henüz ölçülmediyse (ResizeObserver yok) kabın tamamını doldurur', () => {
    const { container } = render(<KeymapperOverlay win={WIN} isEditing={false} />);
    const style = container.querySelector('[data-keymap-frame]').style;
    expect(style.width).toBe('100%');
    expect(style.height).toBe('100%');
  });
});

describe('Oyun içi HUD', () => {
  it('her düğüm bir rozettir; bakış alanı oynarken yalnız silüettir (etiketsiz); tıklamayı engellemez', () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE }, { id: 'l', type: 'look', rx: 0.7, ry: 0.5, radius: 0.18 }, { id: 'j', type: 'dpad', rx: 0.2, ry: 0.7 }] } });
    const { container } = render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(node('fire')).not.toBeNull();
    expect(node('j')).not.toBeNull();
    expect(node('l')).not.toBeNull();                      // silüet: kesik halka
    expect(node('l').textContent).toBe('');                // etiket / ipucu yok: ekranı kirletmez
    expect(container.firstChild.className).toContain('pointer-events-none');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('motor bir tuşa bastığında rozet yanar, bıraktığında söner (canlı geri bildirim)', () => {
    render(<KeymapperOverlay win={WIN} isEditing={false} />);
    const socket = { down() {}, move() {}, up() {} };
    const event = (key) => ({ key, repeat: false, target: {}, preventDefault() {} });
    expect(node('fire').dataset.pressed).toBeUndefined();
    act(() => { handleKeymapperInput(event('f'), true, WIN.id, nodes(), socket, 1000, 500); });
    expect(node('fire').dataset.pressed).toBe('true');
    act(() => { handleKeymapperInput(event('f'), false, WIN.id, nodes(), socket, 1000, 500); });
    expect(node('fire').dataset.pressed).toBeUndefined();
  });

  it('etiketler ayardan kapatılabilir; rozet ölçeği ve saydamlık uygulanır', () => {
    useKeymapStore.getState().setUiPrefs({ showLabels: true, hudOpacity: 0.4 });
    const { rerender } = render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(screen.getByText('Ateş')).toBeInTheDocument();
    expect(node('fire').style.opacity).toBe('0.4');
    act(() => useKeymapStore.getState().setUiPrefs({ showLabels: false }));
    rerender(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(screen.queryByText('Ateş')).toBeNull();
  });

  it('tuş kapağı kısa adı gösterir: harf büyük, fare düğmesi LMB, ok işareti', () => {
    useKeymapStore.setState({ presets: { [PKG]: [
      { id: 'a', type: 'tap', key: 'f', rx: 0.2, ry: 0.2 },
      { id: 'b', type: 'tap', key: 'MouseLeft', rx: 0.4, ry: 0.2 },
      { id: 'c', type: 'tap', key: 'ArrowUp', rx: 0.6, ry: 0.2 },
      { id: 'd', type: 'tap', key: 'Space', mode: 'toggle', rx: 0.8, ry: 0.2 },
    ] } });
    render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(within(node('a')).getByText('F')).toBeInTheDocument();
    expect(within(node('b')).getByText('LMB')).toBeInTheDocument();
    expect(within(node('c')).getByText('↑')).toBeInTheDocument();
    expect(within(node('d')).getByText('Space')).toBeInTheDocument();
  });

  it('rozet eldeki aracı gösterir: klavyede tuş, kolda kolun düğmesi; PlayStation kolunun kendi işareti', () => {
    useKeymapStore.setState({ presets: { [PKG]: [{ ...FIRE, pad: 'PadA' }, { id: 'k', type: 'tap', key: 'k', rx: 0.2, ry: 0.2 }, { id: 'p', type: 'tap', key: '', pad: 'PadB', rx: 0.8, ry: 0.2 }] } });
    render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(within(node('fire')).getByText('F')).toBeInTheDocument();
    expect(within(node('p')).getByText('B')).toBeInTheDocument();          // tuşu yok: kolun düğmesi hep görünür
    act(() => usePadStore.setState({ hand: 'pad', connected: { id: 'x', brand: 'playstation', name: 'PlayStation' } }));
    expect(within(node('fire')).getByText('✕')).toBeInTheDocument();
    expect(within(node('fire')).queryByText('F')).toBeNull();
    expect(within(node('k')).getByText('K')).toBeInTheDocument();          // kolda karşılığı yok: tuşu görünür
  });
});

describe('Bakış alanı silueti', () => {
  it('"Bakış alanını göster" kapalıyken oynarken hiç çizilmez', () => {
    useKeymapStore.setState({
      presets: { [PKG]: [{ id: 'l', type: 'look', rx: 0.7, ry: 0.5, radius: 0.18 }] },
      uiPrefs: { ...DEFAULT_UI_PREFS, showLook: false },
    });
    render(<KeymapperOverlay win={WIN} isEditing={false} />);
    expect(node('l')).toBeNull();
  });
});

describe('nodeOpacity — "Şeffaflık" ayarı düzenleyicide de görünür', async () => {
  const { nodeOpacity, EDIT_PREVIEW_MIN_OPACITY } = await import('../src/keymapper/editor/NodeView.jsx');

  it('oyunda ayar uygulanır, basılıyken tam görünür', () => {
    expect(nodeOpacity({ edit: false, pressed: false, hudOpacity: 0.95 })).toBe(0.95);
    expect(nodeOpacity({ edit: false, pressed: true, hudOpacity: 0.3 })).toBe(1);
  });

  it('düzenleyicide ayar canlı önizlenir (eskiden hep 1 idi: kaydırıcı hiçbir şeyi değiştirmiyordu); seçili düğüm tam kalır', () => {
    expect(nodeOpacity({ edit: true, selected: false, hudOpacity: 0.95 })).toBe(0.95);
    expect(nodeOpacity({ edit: true, selected: false, hudOpacity: 0.75 })).toBe(0.75);
    expect(nodeOpacity({ edit: true, selected: true, hudOpacity: 0.5 })).toBe(1);
  });

  it('düzenleyicide çok düşük ayar düğümü tutulamaz yapmaz (alt sınır); devre dışı düğüm soluk kalır', () => {
    expect(nodeOpacity({ edit: true, selected: false, hudOpacity: 0.2 })).toBe(EDIT_PREVIEW_MIN_OPACITY);
    expect(nodeOpacity({ off: true, edit: true, hudOpacity: 1 })).toBe(0.4);
  });
});
