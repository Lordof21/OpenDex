// The controller in numbers and names. No browser objects here: the reader (padSource.js), the engine, the editor and the drawn
// controller use the same words.
//
// State: { b, x, y, rx, ry, lt, rt } — bit n of `b` is button n of the browser's "standard" layout, sticks −1..1 (right and down are
// positive, dead zone already taken out), triggers 0..1.

/** Index = the standard button number. These names are what a layout stores (`node.pad`). */
export const PAD_BUTTONS = Object.freeze([
  'PadA', 'PadB', 'PadX', 'PadY', 'PadLB', 'PadRB', 'PadLT', 'PadRT', 'PadBack', 'PadStart', 'PadLS', 'PadRS', 'PadUp', 'PadDown', 'PadLeft', 'PadRight', 'PadGuide',
]);
export const isPadButton = (name) => PAD_BUTTONS.includes(name);
/** The system's own button (Xbox, PS): the PC opens its game bar on it, so nothing is assigned to it. */
export const canAssign = (name) => isPadButton(name) && name !== 'PadGuide';
export const STICKS = Object.freeze(['left', 'right']);

const LT = 6;
const RT = 7;
export const REST = Object.freeze({ b: 0, x: 0, y: 0, rx: 0, ry: 0, lt: 0, rt: 0 });

/** Worn sticks rest at up to 0.1. What lies outside is spread over 0..1 again, so that a small push is still a small push. */
export const DEAD_ZONE = 0.12;
export function stick(x, y, dead = DEAD_ZONE) {
  const push = Math.hypot(x, y);
  if (!(push > dead)) return [0, 0];
  const out = Math.min(1, (push - dead) / (1 - dead)) / push;
  return [round(x * out), round(y * out)];
}
const round = (v) => Math.round(v * 1000) / 1000;

/** A trigger counts as pressed from here on, and as let go only below the second: a finger that trembles does not fire twice. */
const TRIGGER_ON = 0.3;
const TRIGGER_OFF = 0.18;

/** The state of a `navigator.getGamepads()` entry. `before`: its last state (for the triggers). */
export function readPad(pad, before = REST) {
  const value = (i) => pad.buttons[i]?.value ?? 0;
  let b = 0;
  pad.buttons.forEach((button, i) => {
    if (i < PAD_BUTTONS.length && i !== LT && i !== RT && button.pressed) b |= 1 << i;
  });
  for (const i of [LT, RT]) if (value(i) > (before.b & (1 << i) ? TRIGGER_OFF : TRIGGER_ON)) b |= 1 << i;
  const [x, y] = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
  const [rx, ry] = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
  return { b, x, y, rx, ry, lt: round(value(LT)), rt: round(value(RT)) };
}

export const samePad = (p, q) => p.b === q.b && p.x === q.x && p.y === q.y && p.rx === q.rx && p.ry === q.ry && p.lt === q.lt && p.rt === q.rt;
export const isAtRest = (state) => samePad(state, REST);
export const isPressed = (state, name) => Boolean(state.b & (1 << PAD_BUTTONS.indexOf(name)));

/** The names that went down and up between two states. */
export function changes(before, now) {
  const differ = before.b ^ now.b;
  const down = [];
  const up = [];
  if (differ) PAD_BUTTONS.forEach((name, i) => { if (differ & (1 << i)) (now.b & (1 << i) ? down : up).push(name); });
  return { down, up };
}

/** Whose controller it is, from the browser's id ("Xbox 360 Controller (XInput…)", "DualSense … (Vendor: 054c …)"). */
export function brandOf(id = '') {
  if (/054c|dualsense|dualshock|playstation/i.test(id)) return 'playstation';
  if (/057e|nintendo|joy-con|pro controller/i.test(id)) return 'nintendo';
  return /xbox|xinput|045e/i.test(id) ? 'xbox' : 'other';
}
export const BRAND_NAMES = Object.freeze({ xbox: 'Xbox', playstation: 'PlayStation', nintendo: 'Nintendo' });

const XBOX = { PadA: 'A', PadB: 'B', PadX: 'X', PadY: 'Y', PadLB: 'LB', PadRB: 'RB', PadLT: 'LT', PadRT: 'RT', PadBack: '⧉', PadStart: '☰', PadLS: 'L3', PadRS: 'R3', PadUp: '▲', PadDown: '▼', PadLeft: '◀', PadRight: '▶', PadGuide: '◎' };
const CAPS = {
  playstation: { ...XBOX, PadA: '✕', PadB: '○', PadX: '□', PadY: '△', PadLB: 'L1', PadRB: 'R1', PadLT: 'L2', PadRT: 'R2' },
  // The browser numbers by place: Nintendo's lower button says B.
  nintendo: { ...XBOX, PadA: 'B', PadB: 'A', PadX: 'Y', PadY: 'X', PadLB: 'L', PadRB: 'R', PadLT: 'ZL', PadRT: 'ZR', PadBack: '−', PadStart: '+' },
};
/** What is printed on the button. */
export const padCap = (name, brand = 'xbox') => (CAPS[brand] || XBOX)[name] || '?';

/**
 * Which way the controller goes. `choice`: 'auto' | 'native' | 'touch' | 'off'. By itself: a layout that has something for the controller
 * is played by touch, everything else gets the real controller. `answer`: what the phone said about a real one (null: not asked yet).
 */
export function routeOf(choice, nodes, answer = null) {
  if (choice === 'off') return 'off';
  if (choice === 'touch') return 'touch';
  if (choice !== 'native' && (nodes || []).some((n) => n.pad && n.enabled !== false)) return 'touch';
  return answer === null || answer === 'ready' ? 'native' : 'touch';
}
