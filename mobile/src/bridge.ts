import NativeOpenDex from './native/NativeOpenDex';
import { parseLink, parseMessage, type LinkInfo, type Outgoing, type Request } from './protocol';
import { applyCaret, applyLink, applyState } from './state/link';
import { applyKey, applySources } from './state/media';
import { applyDigits } from './state/pairing';
import { useSettings } from './state/settings';
import { count } from './state/tips';

/** The only TypeScript file that touches the native module. Nothing here writes a message into a log. */

export type Snapshot = {
  /** The panel's real pixels per inch, for lengths in millimetres. */
  screen: { xdpi: number; ydpi: number };
  app: { version: number; sdk: number; brand: string; model: string };
  /** Packets of motion since the app started, and how many microseconds the last ones waited. */
  motion: { count: number; p50: number; p95: number };
};

type Whole = Snapshot & { link: unknown; state: unknown };

/** What the native side knows by itself. The text comes from our own module, so its shape is taken for granted. */
export function snapshot(): Snapshot {
  return JSON.parse(NativeOpenDex.snapshot()) as Whole;
}

/** Fills the stores and keeps them current until the returned function is called. */
export function startBridge(): () => void {
  // Listening first and reading second: whatever happens in between is heard twice instead of not at all.
  const subscriptions = [
    NativeOpenDex.onLink(onLink), NativeOpenDex.onMessage(onMessage), NativeOpenDex.onVolume(onVolume),
  ];
  const { link, state } = JSON.parse(NativeOpenDex.snapshot()) as Whole;
  onLink(JSON.stringify(link));
  if (state !== null) onMessage(JSON.stringify({ ...state, t: 'state' }));
  return () => subscriptions.forEach((subscription) => subscription.remove());
}

function onLink(json: string): void {
  const info: LinkInfo | null = parseLink(json);
  if (info) applyLink(info);
}

function onMessage(json: string): void {
  const message = parseMessage(json);
  switch (message?.t) {
    case 'ready':
      applyState(message.state);
      break;
    case 'state': {
      const { t: _, ...state } = message;
      applyState(state);
      break;
    }
    case 'sources': {
      const { t: _, ...sources } = message;
      applySources(sources);
      break;
    }
    case 'caret':
      applyCaret({ editable: message.editable, password: message.password });
      break;
    case 'digits':
      applyDigits(message.code);
      break;
  }
}

/** From our own module, after a press of a volume key. */
function onVolume(json: string): void {
  const { src, level } = JSON.parse(json) as { src: string; level: number };
  applyKey(src, level);
}

/** Sent and forgotten; dropped while the PC is not there. */
export function send({ t, ...fields }: Outgoing): void {
  NativeOpenDex.send(t, JSON.stringify(fields));
}

/** Resolves when the PC has done it. Every promise here rejects with a `code`; protocol.ts `reasonOf` reads it. */
export async function request({ t, ...fields }: Request): Promise<void> {
  await NativeOpenDex.request(t, JSON.stringify(fields));
}

/** Connects with a stored PC, also with the one that just did not answer. */
export function usePc(id: string): void {
  count('connect_by_hand');
  NativeOpenDex.usePc(id);
}
/** Resolves when the packets are out; whether the PC wakes up shows by itself. */
export const wake = (): Promise<void> => NativeOpenDex.wake();
export const forgetPc = (id: string): Promise<void> => NativeOpenDex.forgetPc(id);
export const pairFromLink = (url: string): Promise<void> => NativeOpenDex.pairFromLink(url);
export const leavePairing = (): void => NativeOpenDex.leavePairing();
/** A page of Android's own settings. */
export const openSettings = (page: 'network' | 'general'): void => NativeOpenDex.openSettings(page);

/** Something that a finger can feel: `tick` is soft, `start` is clear. Silent when the user has switched it off. */
export function haptic(kind: 'tick' | 'start'): void {
  if (useSettings.getState().haptics) NativeOpenDex.haptic(kind);
}

/** What the volume keys turn. Without a source, or with one whose level nobody knows, they are the phone's. */
export function setVolumeTarget(source: { id: string; level: number | null } | null): void {
  const known = source !== null && source.level !== null;
  NativeOpenDex.setVolumeTarget(known ? JSON.stringify({ src: source.id, level: source.level }) : '');
}

export const copy = (text: string): void => NativeOpenDex.copy(text);

/** How the window behaves: without the system's bars, and with a screen that stays on. */
export function setMode(mode: { immersive: boolean; awake: boolean }): void {
  NativeOpenDex.setMode(JSON.stringify(mode));
}
