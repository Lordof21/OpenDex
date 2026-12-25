import { expect, it } from 'vitest';
import { t } from '../i18n/index.js';
import { phoneLine } from './StandbyPanel.jsx';

it('says which phone it waits for, and the cable before the network', () => {
  expect(phoneLine({ name: 'M55', usb: true, wifi: true })).toBe(t('standby.usb', { name: 'M55' }));
  expect(phoneLine({ name: 'M55', usb: false, wifi: true })).toBe(t('standby.wifi', { name: 'M55' }));
  expect(phoneLine({ name: 'M55', usb: false, wifi: false })).toBe(t('standby.waiting', { name: 'M55' }));
  expect(phoneLine(null)).toBe(t('standby.desc'));
});
