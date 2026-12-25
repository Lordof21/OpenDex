import { afterEach, beforeEach, expect, it } from 'vitest';
import { installPointerFocus } from './pointerFocus.js';

let stop;
beforeEach(() => {
  stop = installPointerFocus();
  document.body.innerHTML = '<button id="plain">a</button><input id="text"><div role="menu"><button id="entry">b</button></div>';
});
afterEach(() => stop());

const el = (id) => document.getElementById(id);
const click = (id) => { el(id).dispatchEvent(new Event('pointerdown', { bubbles: true })); el(id).focus(); };
const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

it.each(['ArrowLeft', 'AudioVolumeUp', 'a', 'Escape'])('a clicked button gives the focus back at %s', (key) => {
  click('plain');
  press(key);
  expect(document.activeElement).toBe(document.body);
});

it('keys for the button itself leave it alone', () => {
  click('plain');
  for (const key of ['Enter', ' ', 'Shift', 'Tab', 'ArrowLeft']) press(key);   // after Tab the user does move by keyboard
  expect(document.activeElement).toBe(el('plain'));
});

it.each(['text', 'entry'])('%s keeps the focus', (id) => {
  click(id);
  press('ArrowDown');
  expect(document.activeElement).toBe(el(id));
});
