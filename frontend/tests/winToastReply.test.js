// Answering from a Windows notification: when it has a text field, and that what is in the field goes out with its own button only,
// to the chat the user saw.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({ ...(await importOriginal()), api: { get: vi.fn(async () => []), post: (...a) => post(...a), put: vi.fn() } }));
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a) => invoke(...a) }));
const shell = vi.fn();
vi.mock('../src/lib/tauriShell.js', async (importOriginal) => ({ ...(await importOriginal()), invokeShell: (...a) => shell(...a), listenShell: () => () => {} }));
vi.mock('../src/links/appLinks.js', async (importOriginal) => ({ ...(await importOriginal()), ensureIcon: async () => {} }));

import { ApiError } from '../src/lib/api.js';
import { useCompanionStore } from '../src/devices/companionStore.js';
import { useNotificationStore } from '../src/state/notificationStore.js';
import { SETTLE_MS } from '../src/winToasts/toastController.js';
import { planFor, signatureOf } from '../src/winToasts/toastModel.js';
import { controllerFor } from '../src/winToasts/useWindowsToasts.js';

const READY = { supported: true, state: 'same', obstacle: null, installed: { version_code: 20 }, reply_access: true };
const button = (id) => ({ action_id: id, title: `Düğme ${id}`, action_type: 'button' });
const message = (over = {}) => ({
  id: 'a1', package: 'com.whatsapp', app_name: 'WhatsApp', category: 'msg', title: 'Ayşe', text: 'Geliyor musun?', is_ongoing: false,
  kind: 'normal', actions: [button(0), button(1), button(2)], fresh: true, can_reply: true, conversation: 'ayse@chat', reply_hint: '', ...over,
});

describe('the text field', () => {
  const ctx = (over) => ({ appName: 'WhatsApp', hideContent: false, canReply: true, soundEnabled: true, now: 1, quietIfFocused: [], ...over });
  const spec = (item, over) => planFor(item, undefined, ctx(over)).spec;

  it('takes the place of one button, and the menu keeps its own', () => {
    const { reply, buttons, contextActions } = spec(message({ web_url: 'https://example.org/a' }));
    expect(reply).toEqual({ id: 'reply', placeholder: 'Yanıt yaz', label: 'Gönder' });
    expect(buttons.map((b) => b.id)).toEqual(['a-0', 'a-1']);
    expect(1 + buttons.length + contextActions.length).toBeLessThanOrEqual(5);
  });

  it('has the hint of the messaging app where there is one', () => {
    expect(spec(message({ reply_hint: 'Mesaj yaz' })).reply.placeholder).toBe('Mesaj yaz');
  });

  it.each([
    ['a message that takes no answer', { can_reply: false }, {}],
    ['a phone that cannot send one now', {}, { canReply: false }],
    ['hidden content', {}, { hideContent: true }],
    ['a call', { kind: 'call' }, {}],
  ])('not for %s; the buttons are as before', (_name, over, more) => {
    const plan = spec(message(over), more);
    expect(plan.reply).toBeNull();
    if (over.kind !== 'call') expect(plan.buttons).toHaveLength(3);
  });

  it('a card that can be answered from now on is another card', () => {
    expect(signatureOf(message())).not.toBe(signatureOf(message({ can_reply: false })));
  });
});

describe('sending', () => {
  let c;
  const received = (item) => c.onBackendEvent({ type: 'notification_received', payload: item });
  const shows = () => invoke.mock.calls.filter(([command]) => command === 'win_toast_show').map(([, args]) => args.spec);
  const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

  beforeEach(async () => {
    vi.useFakeTimers();
    invoke.mockReset().mockResolvedValue(true);
    shell.mockReset().mockResolvedValue(null);
    post.mockReset().mockResolvedValue({ result: 'sent' });
    useCompanionStore.setState({ status: READY });
    useNotificationStore.setState({ notifications: [message()], activeToasts: [], drafts: {}, privacyMode: false });
    c = controllerFor({ current: false });
    received(message());
    await settle();
  });
  afterEach(() => {
    c.dispose();
    vi.useRealTimers();
  });

  it('goes to the chat of the card, also when the notification belongs to another one by now', async () => {
    expect(shows()[0].reply).not.toBeNull();
    useNotificationStore.setState({ notifications: [message({ title: 'Patron', conversation: 'patron@chat' })] });
    await c.onShellEvent({ id: 'a1', action: 'reply', text: ' Geliyorum ' });
    expect(post).toHaveBeenCalledWith(
      '/api/notifications/reply', expect.objectContaining({ id: 'a1', message: 'Geliyorum', conversation: 'ayse@chat' }), expect.anything());
    expect(shell).not.toHaveBeenCalled();
  });

  it.each([
    ['another button', { action: 'a-0', text: 'Yarım kalan' }], ['a click on the card', { action: 'open', text: 'Yarım kalan' }],
    ['the send button with nothing written', { action: 'reply', text: '  ' }], ['no text at all', { action: 'reply' }],
  ])('nothing with %s', async (_name, event) => {
    useNotificationStore.setState({ openNotificationItem: vi.fn(), invokeAction: vi.fn(async () => {}) });
    await c.onShellEvent({ id: 'a1', ...event });
    expect(post).not.toHaveBeenCalledWith('/api/notifications/reply', expect.anything(), expect.anything());
  });

  it.each([
    ['refused', () => post.mockRejectedValue(new ApiError(409, 'Telefon kilitli.', { code: 'phone_locked' })), 'FAILED'],
    ['without a result', () => post.mockResolvedValue({ result: 'unknown' }), 'UNKNOWN'],
  ])('%s: OpenDeX comes to the front with the text on its card', async (_name, prepare, state) => {
    prepare();
    await c.onShellEvent({ id: 'a1', action: 'reply', text: 'Geliyorum' });
    await vi.waitFor(() => expect(shell).toHaveBeenCalledWith('bring_to_front', { label: 'main' }));
    expect(useNotificationStore.getState().drafts.a1).toMatchObject({ text: 'Geliyorum', state, open: true });
    expect(useNotificationStore.getState().activeToasts.map((toast) => toast.id)).toEqual(['a1']);
  });

  it('the notification that comes back with the answer in it is not announced', async () => {
    await c.onShellEvent({ id: 'a1', action: 'reply', text: 'Geliyorum' });
    received(message({ text: 'Sen: Geliyorum' }));
    await settle();
    expect(shows()).toHaveLength(1);
  });
});
