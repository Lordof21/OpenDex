// Real-time Keymapper Input Engine.
// Turns keys, mouse buttons and the game controller into touchscreen gestures over the window's WindowTouchSocket.

import {
  ARROW_DIRECTIONS,
  DIRECTIONS,
  DPAD_SCHEMES,
  LIMITS,
  MOUSE_KEYS,
  isMouseKey,
  isWheelKey,
  normalizeKeyName,
} from './model.js';
import { changes } from '../gamepad/padModel.js';
import { setHand } from '../gamepad/padSource.js';

export { MOUSE_KEYS, isMouseKey, isWheelKey };

const activeDpadState = new Map(); // windowId -> { up, left, down, right, walk, isDown, lastX, lastY }
// windowId -> Map(node id -> { x, y, pid, by }: the tap that is currently held, the finger it uses and who holds it: 'keys', 'pad' or both). A key's `up` is its keyup;
// when the page loses focus while it is held, that keyup never comes — `releaseKeymapperInput` lifts what is recorded here.
const heldTaps = new Map();

// Her sanal parmağın KENDİ işaretçi numarası var. Hepsi 0'ı paylaşınca joystick + bir tuş aynı anda basılı olduğunda telefon
// tek parmak görüyordu: ikinci `down` birincinin yerini alıyor, `up` yanlış parmağı kaldırıyor, hareket ikisinin arasında
// atlıyordu ("tekli tıklama çalışır, çoklu birbirine girer"). 0 = fare, 1 = ikinci parmak (kıstırma/kaydırma): ayrılmış.
export const DPAD_POINTER_ID = 2;
export const FIRST_TAP_POINTER_ID = 3;
export const MAX_TAP_POINTERS = 6; // scrcpy aynı anda en çok 10 işaretçi taşır: fare + 1 + joystick + 6 tuş + fare bakışı
export const LOOK_POINTER_ID = FIRST_TAP_POINTER_ID + MAX_TAP_POINTERS; // 9: fareyle bakış / nişan parmağı

/** Eşleme düzeninin üzerinde durduğu alan (soket uzayında): `x`/`y` sol-üst köşe. Pencerede (0, 0); Workspace görevinde görevin kutusu. */
const WHOLE = Object.freeze({ x: 0, y: 0 });

const MOUSE_KEY_BY_BUTTON = Object.freeze(Object.fromEntries(Object.entries(MOUSE_KEYS).map(([name, button]) => [button, name.toLowerCase()])));
const WHEEL_PULSE_MS = 45;

// ───────────────────────────────────────────────────────────────────────────────────────────────── Etkinlik (canlı HUD)
//
// Hangi düğüm şu an basılı? Rozetler bununla yanar ("tuşa bastım, çalıştı mı?"). Küme DEĞİŞMEZdir (her değişimde yenisi): React'in
// `useSyncExternalStore` anlık görüntüsü kararlı kalır. Joystick için `<id>:up|left|down|right` ek anahtarları da bulunur.
const EMPTY = Object.freeze(new Set());
const activity = new Map(); // windowId -> Set<string>
const activityListeners = new Map(); // windowId -> Set<() => void>

function setActive(windowId, id, on) {
  const current = activity.get(windowId) || EMPTY;
  if (current.has(id) === on) return;
  const next = new Set(current);
  if (on) next.add(id);
  else next.delete(id);
  activity.set(windowId, next);
  activityListeners.get(windowId)?.forEach((listener) => listener());
}

function clearActivity(windowId) {
  if (!(activity.get(windowId)?.size > 0)) return;
  activity.set(windowId, EMPTY);
  activityListeners.get(windowId)?.forEach((listener) => listener());
}

export const getKeymapActivity = (windowId) => activity.get(windowId) || EMPTY;

export function subscribeKeymapActivity(windowId, listener) {
  let set = activityListeners.get(windowId);
  if (!set) {
    set = new Set();
    activityListeners.set(windowId, set);
  }
  set.add(listener);
  return () => set.delete(listener);
}

/** Basılı tutulan tuşların kullanmadığı en küçük işaretçi numarası; hepsi doluysa null (tuş yok sayılır). */
function freeTapPointer(held) {
  const used = new Set([...held.values()].map((tap) => tap.pid));
  for (let pid = FIRST_TAP_POINTER_ID; pid < FIRST_TAP_POINTER_ID + MAX_TAP_POINTERS; pid++) {
    if (!used.has(pid)) return pid;
  }
  return null;
}

function heldTapsOf(windowId) {
  let held = heldTaps.get(windowId);
  if (!held) {
    held = new Map();
    heldTaps.set(windowId, held);
  }
  return held;
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────── Joystick

/** Joystick düğümünün tuş → yön tablosu: şemanın dört tuşu + ok tuşları (her zaman ek). */
function dpadDirectionOf(node, keyName) {
  const scheme = DPAD_SCHEMES[node.scheme] || DPAD_SCHEMES.wasd;
  for (const direction of DIRECTIONS) if (scheme[direction] === keyName) return direction;
  return ARROW_DIRECTIONS[keyName] || null;
}

const newDpadState = () => ({ up: false, left: false, down: false, right: false, walk: false, stickX: 0, stickY: 0, isDown: false, lastX: 0, lastY: 0 });

function handleDpad(dpadNode, keyName, isKeyDown, windowId, touchSocket, deviceW, deviceH, origin) {
  const direction = dpadDirectionOf(dpadNode, keyName);
  const walkKey = dpadNode.walkKey ? normalizeKeyName(dpadNode.walkKey) : null;
  const isWalk = Boolean(walkKey) && keyName === walkKey;
  if (!direction && !isWalk) return false;

  let state = activeDpadState.get(windowId);
  if (!state) {
    state = newDpadState();
    activeDpadState.set(windowId, state);
  }
  if (direction) {
    state[direction] = isKeyDown;
    setActive(windowId, `${dpadNode.id}:${direction}`, isKeyDown);
  }
  if (isWalk) {
    state.walk = isKeyDown;
    setActive(windowId, `${dpadNode.id}:walk`, isKeyDown);
  }
  steer(dpadNode, state, windowId, touchSocket, deviceW, deviceH, origin);
  return true;
}

/** Puts the joystick's finger where the keys or the stick say. A stick that is pushed wins: it knows the angle and how far. */
function steer(dpadNode, state, windowId, touchSocket, deviceW, deviceH, origin) {
  const cx = Math.round(origin.x + dpadNode.rx * deviceW);
  const cy = Math.round(origin.y + dpadNode.ry * deviceH);
  const byStick = state.stickX !== 0 || state.stickY !== 0;
  const walkScale = byStick ? Math.min(1, Math.hypot(state.stickX, state.stickY)) : state.walk ? dpadNode.walkScale ?? LIMITS.walkScale.def : 1;
  const radiusPx = Math.round((dpadNode.radius || LIMITS.dpadRadius.def) * Math.min(deviceW, deviceH) * walkScale);

  const dx = byStick ? state.stickX : (state.right ? 1 : 0) - (state.left ? 1 : 0);
  const dy = byStick ? state.stickY : (state.down ? 1 : 0) - (state.up ? 1 : 0);

  if (dx === 0 && dy === 0) {
    if (state.isDown) {
      touchSocket.up(state.lastX || cx, state.lastY || cy, DPAD_POINTER_ID);
      state.isDown = false;
    }
    setActive(windowId, dpadNode.id, false);
  } else {
    const len = Math.hypot(dx, dy) || 1;
    const targetX = Math.max(origin.x, Math.min(origin.x + deviceW, Math.round(cx + (dx / len) * radiusPx)));
    const targetY = Math.max(origin.y, Math.min(origin.y + deviceH, Math.round(cy + (dy / len) * radiusPx)));

    if (!state.isDown) {
      touchSocket.down(cx, cy, DPAD_POINTER_ID);
      state.isDown = true;
    }
    touchSocket.move(targetX, targetY, DPAD_POINTER_ID);
    state.lastX = targetX;
    state.lastY = targetY;
    setActive(windowId, dpadNode.id, true);
  }
}

/**
 * Handles DOM keydown/keyup events for keymapped controls.
 * Returns true if the key event was handled and consumed.
 */
export function handleKeymapperInput(domEvent, isKeyDown, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin = WHOLE) {
  if (!keymapNodes || keymapNodes.length === 0 || !touchSocket) return false;

  // Never intercept inputs while typing in real text boxes
  if (domEvent.target.closest?.('input, textarea, select')) return false;

  const keyName = normalizeKeyName(domEvent.key);
  let handled = false;

  // 1. Joystick
  const dpadNode = keymapNodes.find((n) => n.type === 'dpad' && n.enabled !== false);
  if (dpadNode && handleDpad(dpadNode, keyName, isKeyDown, windowId, touchSocket, deviceW, deviceH, origin)) handled = true;

  // 2. Tap Key nodes
  if (pressTapNodes(keyName, isKeyDown, Boolean(domEvent.repeat), windowId, keymapNodes, touchSocket, deviceW, deviceH, origin)) handled = true;

  if (handled) {
    setHand('keys');
    domEvent.preventDefault();
  }
  return handled;
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────── Tuşlar

function pressNode(node, windowId, touchSocket, px, py, by) {
  const held = heldTapsOf(windowId);
  if (held.has(node.id)) {
    held.get(node.id).by.add(by);
    return;
  }
  const pid = freeTapPointer(held);
  if (pid === null) return;
  touchSocket.down(px, py, pid);
  held.set(node.id, { x: px, y: py, pid, by: new Set([by]) });
  setActive(windowId, node.id, true);
}

/** `by`: who let go. Held with the key and the controller, it stays down until both have. Without it, the finger goes up in any case. */
function liftNode(node, windowId, touchSocket, by) {
  // Only a tap this engine pressed is lifted, with the finger it pressed with. A keyup for a press that was already
  // released (focus left and came back with the key still held) must not send an `up` — it would lift whatever
  // finger is down at that moment.
  const held = heldTaps.get(windowId);
  const tap = held?.get(node.id);
  if (!tap) return;
  if (by) tap.by.delete(by);
  if (by && tap.by.size) return;
  held.delete(node.id);
  touchSocket.up(tap.x, tap.y, tap.pid);
  setActive(windowId, node.id, false);
}

/** Bir tuşa (klavye, fare düğmesi, tekerlek; `by` 'pad' ise kol düğmesi) bağlı her dokunma noktasına bas / bırak. Bağlı nokta varsa true. */
function pressTapNodes(keyName, isKeyDown, isRepeat, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin, by = 'keys') {
  let handled = false;
  for (const node of keymapNodes) {
    if (node.type !== 'tap' || node.enabled === false) continue;
    if ((by === 'pad' ? node.pad : normalizeKeyName(node.key)) !== keyName) continue;
    const px = Math.round(origin.x + node.rx * deviceW);
    const py = Math.round(origin.y + node.ry * deviceH);

    if (node.mode === 'toggle') {
      // Bas-aç, bas-kapa (koşu kilidi): yalnız basış çalışır, bırakış yok sayılır; basılı tutmanın tekrarı tekrar çevirmez.
      if (isKeyDown && !isRepeat) {
        if (heldTapsOf(windowId).has(node.id)) liftNode(node, windowId, touchSocket);
        else pressNode(node, windowId, touchSocket, px, py, by);
      }
    } else if (isKeyDown) {
      if (!isRepeat) pressNode(node, windowId, touchSocket, px, py, by);
    } else {
      liftNode(node, windowId, touchSocket, by);
    }
    handled = true;
  }
  return handled;
}

/**
 * Fare düğmesi (0 sol · 1 orta · 2 sağ · 3 geri · 4 ileri) → o düğmeye bağlı dokunma noktası (ör. sol tık = ateş). Bağlı nokta yoksa
 * false: çağıran düğmeyi başka türlü işler. Klavye tuşlarıyla aynı parmak havuzunu kullanır.
 */
export function handleKeymapperMouseButton(button, isDown, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin = WHOLE) {
  const keyName = MOUSE_KEY_BY_BUTTON[button];
  if (!keyName || !keymapNodes || keymapNodes.length === 0 || !touchSocket) return false;
  const handled = pressTapNodes(keyName, isDown, false, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin);
  if (handled) setHand('keys');
  return handled;
}

/**
 * Fare tekerleği → `WheelUp` / `WheelDown` tuşuna bağlı dokunma noktası: kısa bir basış (silah değiştirme gibi). Bağlı nokta yoksa false
 * (tekerlek normal kaydırma olarak kalır).
 */
export function handleKeymapperWheel(deltaY, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin = WHOLE) {
  if (!deltaY || !keymapNodes || keymapNodes.length === 0 || !touchSocket) return false;
  const keyName = (deltaY < 0 ? 'WheelUp' : 'WheelDown').toLowerCase();
  const nodes = keymapNodes.filter((n) => n.type === 'tap' && n.enabled !== false && normalizeKeyName(n.key) === keyName);
  if (nodes.length === 0) return false;
  pressTapNodes(keyName, true, false, windowId, nodes, touchSocket, deviceW, deviceH, origin);
  setTimeout(() => {
    // Tekerlek "bırakılmaz": kısa süre sonra kalkar. Bu arada pencere bırakıldıysa (`releaseKeymapperInput`) kalkacak bir şey kalmamıştır.
    for (const node of nodes) liftNode(node, windowId, touchSocket);
  }, WHEEL_PULSE_MS);
  return true;
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────── Fareyle bakış
//
// Oyunlarda fare "hedefe doğru" gider: fare hareketi kamerayı / nişanı çevirir. Telefonda bunun karşılığı, bir bakış alanının
// içine basılı tutulan TEK parmağı fare hareketi kadar kaydırmaktır. Alan parmağın nereye KONACAĞINI söyler; konduktan sonra parmak
// pencerenin kenarına kadar gider (oyun parmağı konduğu yerden tanır, sonra nereye giderse gitsin izler). Kenara varınca kaldırılıp
// yeniden konur: fare sonsuz gidebilir, ekran gidemez.
//
// Yeniden koymak bedelsiz değildir. Oyun dokunmayı kare kare okur: bir karede parmağın kalktığını, sonrakinde konduğunu görür ve konduğu
// karedeki hareketi saymaz. Parmak eskiden alanın kenarında kaldırılırdı ve hareketin kalanı aynı anda gönderilirdi; küçük alanda hızlı
// fare bu yüzden kesiliyordu (2026-12-24; 60 Hz'lik bir oyunun benzetiminde 0,12 yarıçapta hareketin üçte ikisi kayboluyordu). Şimdi:
//   · seyrek: alanın değil pencerenin kenarında, hareketin geldiği yana konarak (önünde en uzun yol kalır);
//   · kayıpsız: hareket, oyun yeni parmağı görene kadar birikir (LOOK_SETTLE_MS), sonra gider; kesirli piksel de taşınır;
//   · mümkünse hiç: fare durunca parmak sessizce alana döner (settleLook), sıradaki hareket tam yolla başlar.
const lookStates = new Map(); // windowId -> { x, y, down, putAt, restX, restY }
/** Two frames of a 60 Hz game: the one that sees the finger gone and the one that sees it back. */
const LOOK_SETTLE_MS = 34;

export const DEFAULT_LOOK = Object.freeze({ rx: 0.72, ry: 0.5, radius: 0.18 });

/** Bakış alanı: düzendeki `look` düğümü, yoksa ekranın sağ yarısının ortası. Soket uzayında merkez + yarıçap (px). */
export function lookRegion(keymapNodes, deviceW, deviceH, origin = WHOLE) {
  const node = (keymapNodes || []).find((n) => n.type === 'look' && n.enabled !== false);
  const rx = node?.rx ?? DEFAULT_LOOK.rx;
  const ry = node?.ry ?? DEFAULT_LOOK.ry;
  const radiusFraction = node?.radius ?? DEFAULT_LOOK.radius;
  return {
    cx: Math.round(origin.x + rx * deviceW),
    cy: Math.round(origin.y + ry * deviceH),
    radius: Math.max(8, Math.round(radiusFraction * Math.min(deviceW, deviceH))),
  };
}

/** Puts the look finger down at (x, y), kept on whole pixels inside the box. */
function putLook(state, touchSocket, x, y, box) {
  state.x = Math.round(clampTo(x, box.x0, box.x1));
  state.y = Math.round(clampTo(y, box.y0, box.y1));
  state.down = true;
  state.putAt = performance.now();
  touchSocket.down(state.x, state.y, LOOK_POINTER_ID);
}

const clampTo = (value, min, max) => Math.max(min, Math.min(max, value));
const lookBox = (b) => (b ? { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h } : { x0: 0, y0: 0, x1: Infinity, y1: Infinity });

/**
 * Fare `dx`, `dy` kadar oynadı (soket uzayında px, duyarlılık uygulanmış). Parmak ilk harekette bakış alanının ortasına konur.
 * `bounds` ({x, y, w, h}): parmağın çıkamayacağı kutu (pencere / görev). `lookId`: etkinlik yayını için bakış düğümünün kimliği.
 * True dönerse gönderilmeyi bekleyen hareket vardır: çağıran bir sonraki karede (0, 0 ile de olur) yeniden çağırır.
 */
export function moveLook(windowId, touchSocket, region, dx, dy, bounds, lookId = 'look') {
  if (!touchSocket) return false;
  let state = lookStates.get(windowId);
  if (!state) {
    state = { x: region.cx, y: region.cy, down: false, putAt: -Infinity, restX: 0, restY: 0 };
    lookStates.set(windowId, state);
  }
  state.restX += dx;
  state.restY += dy;
  // Yalnız tam pikseller gönderilir; kesir bir sonraki hareketle toplanır.
  const wantX = Math.trunc(state.restX);
  const wantY = Math.trunc(state.restY);
  if (wantX === 0 && wantY === 0) return false;

  const box = lookBox(bounds);
  if (!state.down) {
    putLook(state, touchSocket, region.cx, region.cy, box);
    state.putAt = -Infinity;                    // the first touch of all: nothing was turning, so nothing is held back
    setActive(windowId, lookId, true);
  }
  if (performance.now() - state.putAt < LOOK_SETTLE_MS) return true;

  // As much of it as fits before the edge, in the direction of the movement.
  const part = Math.min(
    1,
    wantX > 0 ? (box.x1 - state.x) / wantX : wantX < 0 ? (box.x0 - state.x) / wantX : 1,
    wantY > 0 ? (box.y1 - state.y) / wantY : wantY < 0 ? (box.y0 - state.y) / wantY : 1,
  );
  const stepX = Math.trunc(wantX * part);
  const stepY = Math.trunc(wantY * part);
  if (stepX || stepY) {
    state.x += stepX;
    state.y += stepY;
    state.restX -= stepX;
    state.restY -= stepY;
    touchSocket.move(state.x, state.y, LOOK_POINTER_ID);
  }
  if (part === 1) return false;

  // The edge: up, and down again on the side of the look area the movement comes from.
  const length = Math.hypot(wantX, wantY);
  touchSocket.up(state.x, state.y, LOOK_POINTER_ID);
  putLook(state, touchSocket, region.cx - (wantX / length) * region.radius * 0.9, region.cy - (wantY / length) * region.radius * 0.9, box);
  return true;
}

/** The mouse rests: a finger that has left the look area goes back to its middle now, when nobody is turning. */
export function settleLook(windowId, touchSocket, region, bounds) {
  const state = lookStates.get(windowId);
  if (!state?.down || !touchSocket || Math.hypot(state.x - region.cx, state.y - region.cy) <= region.radius) return;
  touchSocket.up(state.x, state.y, LOOK_POINTER_ID);
  putLook(state, touchSocket, region.cx, region.cy, lookBox(bounds));
}

/** Bakış parmağını kaldırır (Ctrl ile fare serbest, odak kaybı, kilit düştü). Basılı değilse hiçbir şey yapmaz. */
export function releaseLook(windowId, touchSocket, lookId = 'look') {
  const state = lookStates.get(windowId);
  lookStates.delete(windowId);
  if (state?.down) touchSocket?.up(state.x, state.y, LOOK_POINTER_ID);
  setActive(windowId, lookId, false);
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────── Oyun kolu
//
// Aynı noktalar, ikinci giriş (`node.pad`). Düğmeler tuşlar gibidir. Sol çubuk joystick parmağını açısı ve itme miktarıyla taşır. Sağ çubuk
// bakışı çevirir: fare "şu kadar", çubuk "şu hızla" der; bu yüzden itili durduğu sürece her karede `turnByStick` çağrılır.

/** How far a fully pushed stick turns in a second, in heights of the window. With the curve, half a push turns a third as fast: aiming. */
const TURN_PER_SECOND = 1.7;
const TURN_CURVE = 1.6;

/** `state` / `before`: gamepad/padModel.js. */
export function handlePadInput(state, before, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin = WHOLE) {
  if (!keymapNodes?.length || !touchSocket) return;
  const { down, up } = changes(before, state);
  for (const name of up) pressTapNodes(name, false, false, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin, 'pad');
  for (const name of down) pressTapNodes(name, true, false, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin, 'pad');

  const node = keymapNodes.find((n) => n.type === 'dpad' && n.pad && n.enabled !== false);
  if (!node) return;
  const [x, y] = stickOf(state, node.pad);
  const known = activeDpadState.get(windowId);
  if (!known && x === 0 && y === 0) return;
  const dpad = known || newDpadState();
  activeDpadState.set(windowId, dpad);
  if (dpad.stickX === x && dpad.stickY === y) return;
  dpad.stickX = x;
  dpad.stickY = y;
  steer(node, dpad, windowId, touchSocket, deviceW, deviceH, origin);
  // The badge shows eight directions, as it does for the keys.
  const near = 0.38 * Math.hypot(x, y);
  for (const [direction, on] of [['left', x < -near], ['right', x > near], ['up', y < -near], ['down', y > near]]) {
    setActive(windowId, `${node.id}:${direction}`, on || dpad[direction]);
  }
}

const stickOf = (state, stick) => (stick === 'left' ? [state.x, state.y] : [state.rx, state.ry]);

/** Turns the view for `ms` of a pushed stick. True: call it again next frame. */
export function turnByStick(state, ms, windowId, keymapNodes, touchSocket, deviceW, deviceH, origin = WHOLE, sensitivity = 1) {
  const node = keymapNodes?.find((n) => n.type === 'look' && n.pad && n.enabled !== false);
  if (!node || !touchSocket) return false;
  const [x, y] = stickOf(state, node.pad);
  const push = Math.min(1, Math.hypot(x, y));
  const step = push ? (push ** TURN_CURVE / push) * TURN_PER_SECOND * deviceH * (Math.min(ms, 50) / 1000) * sensitivity : 0;
  const frame = { x: origin.x, y: origin.y, w: deviceW, h: deviceH };
  const waiting = moveLook(windowId, touchSocket, lookRegion(keymapNodes, deviceW, deviceH, origin),
    x * step * node.sensX, y * step * node.sensY * (node.invertY ? -1 : 1), frame, node.id);
  return push > 0 || waiting;
}

export const isLookHeld = (windowId) => Boolean(lookStates.get(windowId)?.down);

/**
 * Forgets every key this window's keymap holds down and lifts the matching fingers.
 *
 * Without it a lost keyup (window blur, focus moved to another window, editing started, window closed) leaves the
 * joystick "pressed" in this module: the phone keeps the finger down, and when the player returns the engine still
 * believes W is held — so the next W press sends no `down` at all and the character cannot be steered.
 */
export function releaseKeymapperInput(windowId, touchSocket) {
  releaseLook(windowId, touchSocket);
  const dpad = activeDpadState.get(windowId);
  activeDpadState.delete(windowId);
  if (dpad?.isDown) touchSocket?.up(dpad.lastX, dpad.lastY, DPAD_POINTER_ID);

  const taps = heldTaps.get(windowId);
  heldTaps.delete(windowId);
  if (taps) for (const tap of taps.values()) touchSocket?.up(tap.x, tap.y, tap.pid);
  clearActivity(windowId);
}
