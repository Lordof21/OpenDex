// Bildirim merkezi: bir uygulamanın bildirimleri TEK karttır (ikon bir kez, mesajlar yapışık satırlar). Kapalıyken en yeni beş
// mesaja kadar okunur; açınca metinler kayarak açılır ve saklı mesajlar karta akarak katılır. Kart çıkışı nedenine göre; FLIP yok.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import NotificationCenterList, { PEEK_MESSAGES } from '../src/notifications/NotificationCenterList.jsx';
import { toCardModel } from '../src/notifications/notificationVisuals.js';
import { centerCardVariants } from '../src/ui/motion.js';
import { GLIDE, heightPresence } from '../src/notifications/notificationMotion.js';

const LONG = 'Merhaba, bu metin iki satıra sığmayacak kadar uzun bir bildirim gövdesidir; açılınca tamamı görünmeli ve kapanınca yeniden kısalmalı.';
let clock = 0;
const n = (id, extra = {}) => toCardModel({
  id, package: 'com.google.android.gm', app_name: 'Gmail', title: `Konu ${id}`, text: `Metin ${id}`, timestamp: Date.now() / 1000 - (clock += 1), read: false, ...extra,
});
const mount = (models, handlers = {}) => render(<NotificationCenterList models={models} onOpen={vi.fn()} onDismiss={vi.fn()} onDismissMany={vi.fn()} {...handlers} />);
const row = (name) => screen.queryByRole('button', { name: new RegExp(`Gmail, ${name}`) });

describe('bildirim merkezi: tek kartta toplanan bildirimler', () => {
  afterEach(cleanup);

  it('bir uygulamanın bildirimleri TEK kart: ad bir kez, kapalıyken 4 mesajın 4\'ü de tek satırda, sayı hapta', () => {
    mount([n('a'), n('b'), n('c'), n('d')]);
    const card = screen.getByLabelText('Gmail, 4 bildirim');
    expect(card.textContent.split('Gmail').length - 1).toBe(1);
    for (const id of ['a', 'b', 'c', 'd']) expect(row(`Konu ${id}`)).not.toBeNull();
    const pill = within(card).getByRole('button', { name: 'Grubu genişlet' });
    expect(pill).toHaveTextContent('4');
    // one line per message: its text sits beside the title — the same element that later glides down to its own line
    expect(within(row('Konu a')).getAllByText('Metin a')).toHaveLength(1);
    expect(within(card).queryByRole('button', { name: 'Metnin tamamını göster' })).toBeNull();
  });

  it('kapalı kartta sınır 5 mesajdır; fazlası genişletince gelir', () => {
    expect(PEEK_MESSAGES).toBe(5);
    mount(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => n(id)));
    const card = screen.getByLabelText('Gmail, 7 bildirim');
    expect(row('Konu e')).not.toBeNull();
    expect(row('Konu f')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Grubu genişlet' }));
    expect(row('Konu g')).not.toBeNull();
  });

  it('hap açılınca her mesaj kendi satırına iner, saklılar AYNI karta katılır; sayı söner, hap ⌃ olur', () => {
    mount([n('a', { text: LONG }), n('b'), n('c', { text: LONG })]);
    const card = screen.getByLabelText('Gmail, 3 bildirim');
    fireEvent.click(within(card).getByRole('button', { name: 'Grubu genişlet' }));
    expect(card.contains(row('Konu c'))).toBe(true);
    const pill = within(card).getByRole('button', { name: 'Grubu daralt' });
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    // the messages with more to say get their own pill; their texts are not opened by the group's
    expect(within(card).getAllByRole('button', { name: 'Metnin tamamını göster' })).toHaveLength(2);
    expect(within(card).queryByRole('button', { name: 'Metni daralt' })).toBeNull();
  });

  it('başlığın yanında yer yoksa metin yana gitmez: kendi satırında katlanır, grup açılınca aynı yerden açılır', () => {
    // a test DOM lays nothing out: no room beside any title, as with a very long one
    mount([n('a'), n('b')]);
    const card = screen.getByLabelText('Gmail, 2 bildirim');
    const text = () => row('Konu a').querySelectorAll('[data-text-state]')[1];
    expect(text()).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(within(card).getByRole('button', { name: 'Grubu genişlet' }));
    expect(text()).not.toHaveAttribute('aria-hidden');
  });

  it('bir mesajın metni YALNIZ kendi okuyla açılır; öteki mesajlar olduğu gibi kalır', () => {
    mount([n('a', { text: LONG }), n('b', { text: LONG })]);
    const card = screen.getByLabelText('Gmail, 2 bildirim');
    fireEvent.click(within(card).getByRole('button', { name: 'Grubu genişlet' }));
    const [first, second] = within(card).getAllByRole('button', { name: 'Metnin tamamını göster' });
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(first).toHaveAccessibleName('Metni daralt');
    expect(second).toHaveAttribute('aria-expanded', 'false');
  });

  it('tek bildirim: grup başlığı yok; uzunsa kendi hapı metni açar, kısaysa hap yok', () => {
    const { unmount } = mount([n('a')]);
    expect(screen.queryByLabelText(/bildirim$/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Metnin tamamını göster' })).toBeNull();
    unmount();
    mount([n('a', { text: LONG })]);
    fireEvent.click(screen.getByRole('button', { name: 'Metnin tamamını göster' }));
    expect(screen.getByRole('button', { name: 'Metni daralt' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('bir mesaja basmak onu açar; hapı ve ✕ onu açmaz; kartın ✕\'i hepsini kapatır', () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    const onDismissMany = vi.fn();
    const models = [n('a'), n('b')];
    mount(models, { onOpen, onDismiss, onDismissMany });
    fireEvent.click(row('Konu b'));
    expect(onOpen).toHaveBeenCalledWith(models[1]);
    fireEvent.click(within(row('Konu b')).getByRole('button', { name: 'Bildirimi kapat' }));
    expect(onDismiss).toHaveBeenCalledWith(models[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Grubu genişlet' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Gmail bildirimlerinin tümünü temizle' }));
    expect(onDismissMany).toHaveBeenCalledWith(models);
  });

  it('çıkış nedenine göre: kapatılan kart sağa kayar', () => {
    expect(centerCardVariants.exit(0)).toEqual(expect.objectContaining({ x: 36, opacity: 0 }));
    expect(centerCardVariants.exit('dismiss')).toEqual(expect.objectContaining({ x: 36 }));
  });

  it('yeni/kapanan mesajın yeri akışla açılır/kapanır; açılma yayı taşmadan süzülür', () => {
    expect(heightPresence.initial.height).toBe(0);
    expect(heightPresence.animate.height).toBe('auto');
    expect(heightPresence.exit.transition.height.delay).toBeGreaterThan(0);
    const ratio = GLIDE.damping / (2 * Math.sqrt(GLIDE.stiffness * GLIDE.mass));
    expect(ratio).toBeGreaterThan(0.85);      // no bounce
    expect(ratio).toBeLessThanOrEqual(1);     // and no crawl
  });
});

describe('bildirim merkezi: kapalı metin iki satır, açma düğmesi ölçüye göre', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  // jsdom lays nothing out: a text's laid-out height is given here (title one line; the text N lines of 16 px).
  const laidOut = (bodyLines) => vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height() {
    const p = this.querySelector?.('p');
    return this.querySelector?.('h4') ? 18 : p ? (p.textContent === LONG ? bodyLines : 1) * 16 : 0;
  });
  const open = () => fireEvent.click(within(screen.getByLabelText('Gmail, 2 bildirim')).getByRole('button', { name: 'Grubu genişlet' }));

  it('iki satıra sığan metin açma düğmesi almaz (bir sözcük taşıyor diye açtırılmaz); kendi satırında satır kırar', () => {
    laidOut(2);
    mount([n('a', { text: LONG }), n('b')]);
    open();
    expect(screen.queryByRole('button', { name: 'Metnin tamamını göster' })).toBeNull();
    expect(within(row('Konu a')).getByText(LONG)).not.toHaveClass('whitespace-nowrap');
  });

  it('iki satıra sığmayan metin açma düğmesi alır', () => {
    laidOut(4);
    mount([n('a', { text: LONG }), n('b')]);
    open();
    expect(screen.getAllByRole('button', { name: 'Metnin tamamını göster' })).toHaveLength(1);
  });
});
