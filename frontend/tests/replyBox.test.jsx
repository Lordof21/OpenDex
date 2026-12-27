// Answering a message on its card. What must never happen: a text in another chat, the same text twice, "sent" when it was not,
// and a text that is gone because the card was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const post = vi.fn();
const put = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { get: vi.fn().mockResolvedValue({}), post: (...a) => post(...a), put: (...a) => put(...a) },
}));

import { ApiError, api } from '../src/lib/api.js';
import { useCompanionStore } from '../src/devices/companionStore.js';
import NotificationCenterList from '../src/notifications/NotificationCenterList.jsx';
import Reply from '../src/notifications/ReplyBox.jsx';
import ToastContainer from '../src/notifications/ToastContainer.jsx';
import { toCardModel } from '../src/notifications/notificationVisuals.js';
import { useNotificationStore } from '../src/state/notificationStore.js';

const READY = { supported: true, state: 'same', obstacle: null, installed: { version_code: 20 }, reply_access: true };
const AYSE = {
  id: 'n1', android_key: 'k1', package: 'com.whatsapp', app_name: 'WhatsApp', title: 'Ayşe', text: 'Geliyor musun?', category: 'msg',
  timestamp: Date.now() / 1000 - 30, read: false, actions: [], lines: [],
  can_reply: true, conversation: 'ayse@chat', reply_hint: '', reply_choices: ['Tamam', 'Geliyorum'],
};
const CAN = { ...AYSE, id: 'n2', android_key: 'k2', title: 'Can', text: 'Toplantı var', conversation: 'can@chat' };
const store = () => useNotificationStore.getState();
const event = (type, payload) => act(async () => { store().applyBackendEvent({ type, payload }); });

const onOpen = vi.fn();
const cardTouched = vi.fn();
function Card({ privacy = false }) {
  const item = useNotificationStore((s) => s.notifications.find((n) => n.id === 'n1'));
  return item && <div onClick={cardTouched} onKeyDown={cardTouched}><Reply model={toCardModel(item)} privacy={privacy} onOpen={onOpen} /></div>;
}

const field = () => screen.getByRole('textbox');
const button = (name) => screen.getByRole('button', { name });
const press = (name) => act(async () => { fireEvent.click(button(name)); });
const write = (text) => act(async () => { fireEvent.change(field(), { target: { value: text } }); });
const key = (name, more) => act(async () => { fireEvent.keyDown(field(), { key: name, ...more }); });
async function start(text) {
  render(<Card />);
  await press('Yanıtla');
  if (text) await write(text);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  post.mockReset().mockResolvedValue({ result: 'sent' });
  put.mockReset().mockResolvedValue({ result: 'done' });
  onOpen.mockClear();
  cardTouched.mockClear();
  useCompanionStore.setState({ ...useCompanionStore.getInitialState(), status: READY }, true);
  useNotificationStore.setState({ notifications: [AYSE, CAN], activeToasts: [], drafts: {}, soundEnabled: false });
});
afterEach(() => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('the field', () => {
  it('opens with the focus in it, and nothing done in it reaches the card', async () => {
    await start('Geliyorum');
    expect(field()).toHaveFocus();
    await key('Delete');
    fireEvent.click(field());
    expect(cardTouched).not.toHaveBeenCalled();
  });

  it('Enter sends, Shift+Enter does not, and an IME keeps its Enter', async () => {
    await start('  Geliyorum ');
    await key('Enter', { shiftKey: true });
    await key('Enter', { keyCode: 229 });
    expect(post).not.toHaveBeenCalled();
    await key('Enter');
    expect(post).toHaveBeenCalledTimes(1);
    const [path, body, options] = post.mock.calls[0];
    expect(path).toBe('/api/notifications/reply');
    expect(body).toMatchObject({ id: 'n1', message: 'Geliyorum', conversation: 'ayse@chat' });
    expect(body.reply_id).toMatch(/^[0-9a-f]{32}$/);
    expect(options.timeoutMs).toBeGreaterThan(12_000);
  });

  it('sends nothing but spaces to nobody', async () => {
    await start('   ');
    await key('Enter');
    expect(button('Gönder')).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('counts the last characters', async () => {
    await start('x'.repeat(3799));
    expect(screen.queryByText(/karakter kaldı/)).toBeNull();
    await write('x'.repeat(3990));
    expect(screen.getByText('10 karakter kaldı')).toBeInTheDocument();
  });

  it('keeps the text when it is closed, and drops an empty field', async () => {
    await start('Yarın');
    await key('Escape');
    await press('Yanıtla');
    expect(field()).toHaveValue('Yarın');
    await write('');
    await key('Escape');
    expect(store().drafts).toEqual({});
  });

  it('sends one of the ready answers with one press', async () => {
    await start();
    await press('Tamam');
    expect(post.mock.calls[0][1].message).toBe('Tamam');
  });

  it('is not there in private mode, for a message that takes no answer, and without the phone app\'s PC side', async () => {
    const { rerender } = render(<Card privacy />);
    expect(screen.queryByRole('button')).toBeNull();
    useCompanionStore.setState({ status: { ...READY, supported: false } });
    rerender(<Card />);
    expect(screen.queryByRole('button')).toBeNull();
    act(() => { useCompanionStore.setState({ status: READY }); });
    expect(button('Yanıtla')).toBeInTheDocument();
    act(() => { useNotificationStore.setState({ notifications: [{ ...AYSE, can_reply: false }] }); });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('what came of it', () => {
  it('while it is on its way a second Enter counts for nothing', async () => {
    let answer;
    post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await start('Tamam mı');
    await key('Enter');
    await key('Enter');
    expect(post).toHaveBeenCalledTimes(1);
    expect(field()).toHaveAttribute('readonly');
    await act(async () => { answer({ result: 'sent' }); });
    expect(screen.getByRole('status')).toHaveTextContent('Gönderildi');
    expect(screen.getByRole('status')).toHaveTextContent('Tamam mı');
    expect(store().notifications.find((n) => n.id === 'n1').read).toBe(true);
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(button('Yanıtla')).toBeInTheDocument();
  });

  it('handed over: says so and offers the chat', async () => {
    post.mockResolvedValue({ result: 'handed' });
    await start('Tamam');
    await key('Enter');
    expect(screen.getByRole('status')).toHaveTextContent('WhatsApp uygulamasına verildi');
    await press('Sohbeti aç');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }));
  });

  it('a refusal keeps the text, says why, and is sent again under a new number', async () => {
    post.mockRejectedValueOnce(new ApiError(409, 'Telefon kilitli.', { code: 'phone_locked' }));
    await start('Tamam');
    await key('Enter');
    expect(screen.getByText('Telefon kilitli.')).toBeInTheDocument();
    expect(field()).toHaveValue('Tamam');
    await press('Yeniden gönder');
    const [first, second] = post.mock.calls.map(([, body]) => body.reply_id);
    expect(first).not.toBe(second);
    expect(screen.getByRole('status')).toHaveTextContent('Gönderildi');
  });

  it.each([
    ['the backend does not know', () => post.mockResolvedValue({ result: 'unknown' })],
    ['no answer in time', () => post.mockRejectedValue(new ApiError(408, 'süre'))],
    ['the network broke', () => post.mockRejectedValue(new TypeError('failed to fetch'))],
    ['the backend broke', () => post.mockRejectedValue(new ApiError(500, 'x'))],
  ])('unknown (%s): it may have gone out, so there is no sending again', async (_why, prepare) => {
    prepare();
    await start('Tamam');
    await key('Enter');
    expect(screen.getByRole('status')).toHaveTextContent('Gitmiş olabilir');
    expect(screen.queryByRole('button', { name: 'Yeniden gönder' })).toBeNull();
    expect(button('Sohbeti aç')).toBeInTheDocument();
  });

  it('the answer that comes back in the notification is no new message', async () => {
    await start('Geliyorum');
    await key('Enter');
    await event('notification_updated', { ...AYSE, text: 'Sen: Geliyorum' });
    expect(store().activeToasts).toEqual([]);
    await event('notification_updated', { ...AYSE, text: 'Süper!' });
    expect(store().activeToasts).toHaveLength(1);
  });
});

describe('the chat', () => {
  it('that changes under the hand stops the sending until the user says so', async () => {
    await start('Seni seviyorum');
    await event('notification_updated', { ...AYSE, title: 'Patron', text: 'Rapor nerede?', conversation: 'patron@chat' });
    expect(field()).toHaveValue('Seni seviyorum');
    expect(screen.getByText('Sohbet değişti, kontrol et')).toBeInTheDocument();
    await key('Enter');
    expect(post).not.toHaveBeenCalled();
    await press('Bu sohbete yaz');
    await key('Enter');
    expect(post.mock.calls[0][1].conversation).toBe('patron@chat');
  });

  it('that comes back in another notification gets the text that was left', async () => {
    await start('Yarın görü');
    await event('notification_cleared', { id: 'n1' });
    expect(store().drafts.n1.text).toBe('Yarın görü');
    await event('notification_received', { ...CAN, id: 'n8', android_key: 'k8' });
    expect(store().drafts).toHaveProperty('n1');
    await event('notification_received', { ...AYSE, id: 'n9', android_key: 'k9' });
    expect(Object.keys(store().drafts)).toEqual(['n9']);
    expect(store().drafts.n9.text).toBe('Yarın görü');
  });

  it('that does not come back is forgotten after ten minutes; a finished answer goes with its card', async () => {
    await start('Yarın');
    await event('notification_cleared', { id: 'n1' });
    await act(async () => { vi.advanceTimersByTime(9 * 60_000); });
    expect(store().drafts).toHaveProperty('n1');
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(store().drafts).toEqual({});

    await act(async () => { await store().sendReply('n2', 'Tamam', CAN); });
    await event('notification_cleared', { id: 'n2' });
    expect(store().drafts).toEqual({});
  });
});

describe('what is missing', () => {
  it("the phone's app: nothing on the card speaks of answering", () => {
    useCompanionStore.setState({ status: { ...READY, answers: {}, state: 'not_installed', installed: null } });
    render(<Card />);
    expect(screen.queryByRole('button', { name: 'Yanıtla' })).toBeNull();
  });

  it.each([
    [{ state: 'old_broken' }, 'Uygulamayı güncelle'],
  ])('%o: the panel', async (change, words) => {
    useCompanionStore.setState({ status: { ...READY, answers: {}, ...change } });
    await start();
    await press(words);
    expect(useCompanionStore.getState().panel).toBe('open');
  });

  it('access: asked for here, and the field takes its place', async () => {
    useCompanionStore.setState({ status: { ...READY, reply_access: false } });
    api.get.mockResolvedValueOnce({ ...READY, reply_access: false });
    await start();
    expect(screen.getByText(/hiçbirini saklamaz/)).toBeInTheDocument();
    await press('Bildirimlere cevap vermeyi aç');
    expect(put).toHaveBeenCalledWith('/api/companion/reply-access', { on: true });
    act(() => { useCompanionStore.setState({ status: READY }); });
    expect(field()).toHaveFocus();
  });

  it('access that is long given: the phone is asked once more before anyone is sent there', async () => {
    useCompanionStore.setState({ status: { ...READY, reply_access: false } });
    api.get.mockResolvedValueOnce(READY);
    await start();
    expect(screen.queryByRole('button', { name: 'Bildirimlere cevap vermeyi aç' })).toBeNull();
    expect(field()).toHaveFocus();
    expect(put).not.toHaveBeenCalled();
  });

  it('access that was taken away on the phone is looked up again', async () => {
    post.mockRejectedValue(new ApiError(409, 'kapalı', { code: 'reply_off' }));
    await start('Tamam');
    api.get.mockClear();
    await key('Enter');
    expect(api.get).toHaveBeenCalledWith('/api/companion');
  });
});

describe('the card does not slip away while one writes', () => {
  const late = { ...CAN, id: 'n5', android_key: 'k5', title: 'Efe', timestamp: Date.now() / 1000, conversation: 'efe@chat' };

  it('in the center: what arrives joins afterwards', async () => {
    const List = () => <NotificationCenterList models={useNotificationStore((s) => s.notifications).map(toCardModel)} onOpen={onOpen} />;
    useNotificationStore.setState({ notifications: [{ ...AYSE, package: 'org.telegram.messenger' }, { ...CAN, can_reply: false }] });
    render(<List />);
    await press('Yanıtla');
    await write('Bir dakika');
    await event('notification_received', late);
    expect(screen.queryByText('Efe')).toBeNull();
    await write('');
    expect(screen.getByText('Efe')).toBeInTheDocument();
  });

  it('on the heads-up card: it stays in its place, and its time stands still', async () => {
    useNotificationStore.setState({ activeToasts: [AYSE] });
    render(<ToastContainer />);
    await press('Yanıtla');
    await write('Bir dakika');
    await event('notification_received', late);
    await event('notification_received', { ...late, id: 'n6', android_key: 'k6' });
    await event('notification_received', { ...late, id: 'n7', android_key: 'k7' });
    expect(store().activeToasts.map((toast) => toast.id)).toEqual(['n1', 'n5', 'n7']);
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(store().activeToasts.map((toast) => toast.id)).toEqual(['n1']);
  });
});
