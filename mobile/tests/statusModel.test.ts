jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'tr-TR' }] }));

import en from '../src/locales/en.json';
import tr from '../src/locales/tr.json';
import { initI18n } from '../src/i18n';
import { offers, systemOf } from '../src/lib/pcSystem';
import { reasonText, statusOf } from '../src/lib/statusModel';
import { REASONS, type LinkInfo, type PcState, type Reason } from '../src/protocol';

initI18n();

const PC = { id: '0123456789abcdef', name: 'Desk', version: '1', endpoint: '' };
const STATE: PcState = {
  lock: 'open', front: 'normal', control: 'on', opendex: 'running', own_window: false,
  scroll_natural: true, app: 'ok', bundled: 1, can_sleep: true, wired: true,
};
const at = (link: LinkInfo['link'], change: Partial<Parameters<typeof statusOf>[0]> = {}) =>
  statusOf({
    link, reason: null, pc: PC, pcs: [{ id: PC.id, name: PC.name, wired: false, valid: true }], state: STATE, ...change,
  });
const waiting = (reason: Reason) => at('WAITING', { reason });

test('every name has words, and none shows itself', () => {
  for (const reason of REASONS) {
    expect(reasonText(reason)).not.toContain('.');
    expect(waiting(reason).text).not.toContain('reason');
  }
});

test.each<[Reason, string, string | null]>([
  ['unknown_phone', 'Bu PC telefonu tanımıyor', 'PC\'ye bağla'],
  ['proto_app_old', 'Güncelleme gerekli', 'Güncelle'],
  ['proto_pc_old', 'Bu PC\'deki OpenDeX eski', null],
  ['busy', 'PC başka telefonlara bağlı', 'Yeniden dene'],
  ['pc_off', 'PC kapalı', null],
  ['other_network', 'Aynı ağda değilsiniz', 'Ağ ayarı'],
  ['no_network', 'Wi-Fi kapalı', 'Ağ ayarı'],
  ['no_answer', 'PC cevap vermiyor', 'Yeniden dene'],
  ['firewall', 'PC\'nin güvenlik duvarı engelliyor', 'Nasıl açılır'],
  ['cut', 'PC bağlantıyı kesti', 'Bağlan'],
  ['updating', 'Güncelleniyor', null],
])('waiting because of %s', (reason, text, button) => {
  const status = waiting(reason);
  expect(status.text).toBe(text);
  expect(status.action?.label ?? null).toBe(button);
});

test('only a PC on a cable can be woken', () => {
  expect(waiting('pc_asleep')).toMatchObject({ text: 'PC uyuyor', action: null });
  const wired = at('WAITING', { reason: 'pc_asleep', pcs: [{ id: PC.id, name: PC.name, wired: true, valid: true }] });
  expect(wired.action?.name).toBe('wake');
});

test('without a connection', () => {
  expect(at('UNPAIRED', { pc: null, pcs: [] }).action?.name).toBe('pair');
  expect(at('IDLE')).toMatchObject({ text: 'Bağlı değil', action: { name: 'retry' } });
  expect(at('CONNECTING')).toMatchObject({ text: 'Bağlanıyor', tone: 'busy' });
  expect(at('RECONNECTING')).toMatchObject({ text: 'Yeniden bağlanıyor', tone: 'busy' });
});

test('connected, the PC says its name, and a short break changes no word', () => {
  expect(at('CONNECTED')).toMatchObject({ text: 'Desk', tone: 'ok', action: null, hasUpdate: false });
  expect(at('GRACE')).toMatchObject({ text: 'Desk', tone: 'busy' });
});

test('of several things in the way the first one is said', () => {
  const say = (state: Partial<PcState>, gestureTaken = false) =>
    at('CONNECTED', { state: { ...STATE, ...state }, gestureTaken }).text;
  expect(say({ front: 'admin' })).toBe('Bu pencere PC\'den yönetiliyor');
  expect(say({ front: 'admin', lock: 'locked' })).toBe('PC kilitli');
  expect(say({ lock: 'secure' })).toBe('PC\'de onay bekliyor');
  expect(say({ lock: 'locked', control: 'off' })).toBe('PC\'de izin bekliyor');
  expect(say({ front: 'admin' }, true)).toBe('Bu pencere PC\'den yönetiliyor');
  expect(say({}, true)).toBe('Telefonun kısayolu araya giriyor');
});

test('an update that can wait is only a dot', () => {
  expect(at('CONNECTED', { state: { ...STATE, app: 'update' } })).toMatchObject({ text: 'Desk', hasUpdate: true });
});

test('both languages have the same texts with the same gaps', () => {
  const gaps = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
  for (const [key, text] of Object.entries(tr)) expect(gaps(en[key as keyof typeof tr])).toEqual(gaps(text));
});

test('a PC that waits for a permission says where it is given', () => {
  const mac = at('CONNECTED', { state: { ...STATE, os: 'macos', can: ['windows', 'arrange'], needs: ['input', 'screen'] } });
  expect(mac.text).toBe('PC\'de izin gerekiyor');
  expect(mac.detail).toContain('Erişilebilirlik');
  expect(at('CONNECTED', { state: { ...STATE, os: 'linux', needs: ['input'] } }).detail).toContain('uzaktan kumanda');
  expect(at('CONNECTED', { state: { ...STATE, os: 'macos', needs: ['screen'] } }).text).toBe('Desk');
});

test('only a PC with Windows speaks of Windows', () => {
  const locked = (os?: string) => at('CONNECTED', { state: { ...STATE, lock: 'locked', os } }).detail;
  expect(locked()).toContain('Windows');
  expect(locked('windows')).toContain('Windows');
  expect(locked('linux')).not.toContain('Windows');
});

test('a PC that does not say what it can, can everything', () => {
  expect(offers(STATE, 'touch') && offers(null, 'feel')).toBe(true);
  expect(offers({ ...STATE, can: ['windows'] }, 'touch')).toBe(false);
  expect(systemOf({ ...STATE, os: 'plan9' })).toBe('windows');
});
