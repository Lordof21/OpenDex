import { PermissionsAndroid } from 'react-native';
import NativeOpenDex from './native/NativeOpenDex';
import { parseLink, parseMessage, type LinkInfo, type Outgoing, type Request } from './protocol';
import { applyFiles } from './state/files';
import { applyCaret, applyLink, applyPower, applyState, useLink } from './state/link';
import { applyKey, applySources } from './state/media';
import { applyDigits } from './state/pairing';
import { applyDevret, applyPictures, applyWindows, forgetWindows } from './state/pc';
import { useSettings } from './state/settings';
import { applyLock } from './state/tab';
import { count } from './state/tips';
import { applyViewClosed, applyViewOpened, closeView } from './state/view';

/** The only TypeScript file that touches the native module. Nothing here writes a message into a log. */

export type Snapshot = {
  /** The panel's real pixels per inch, for lengths in millimetres. */
  screen: { xdpi: number; ydpi: number };
  app: { version: number; sdk: number; brand: string; model: string };
  /** Packets of motion since the app started, and how many microseconds the last ones waited. */
  motion: { count: number; p50: number; p95: number };
};

type Whole = Snapshot & { link: unknown; state: unknown; pictures: Record<string, string>; locked: boolean };

/** What the native side knows by itself. The text comes from our own module, so its shape is taken for granted. */
export function snapshot(): Snapshot {
  return JSON.parse(NativeOpenDex.snapshot()) as Whole;
}

/** Fills the stores and keeps them current until the returned function is called. */
export function startBridge(): () => void {
  // Listening first and reading second: whatever happens in between is heard twice instead of not at all.
  const subscriptions = [
    NativeOpenDex.onLink(onLink), NativeOpenDex.onMessage(onMessage), NativeOpenDex.onVolume(onVolume),
    NativeOpenDex.onFiles(applyFiles),
  ];
  NativeOpenDex.outbox('list', '');
  const { link, state, pictures, locked } = JSON.parse(NativeOpenDex.snapshot()) as Whole;
  applyLock(locked);
  applyPictures(pictures);
  onLink(JSON.stringify(link));
  if (state !== null) onMessage(JSON.stringify({ ...state, t: 'state' }));
  return () => subscriptions.forEach((subscription) => subscription.remove());
}

function onLink(json: string): void {
  const info: LinkInfo | null = parseLink(json);
  if (!info) return;
  if (info.pc?.id !== useLink.getState().pc?.id) {
    forgetWindows();
    closeView();
  }
  applyLink(info);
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
    case 'windows':
      applyWindows(message.items);
      break;
    case 'devret':
      applyDevret({ phone: message.phone, items: message.items });
      break;
    case 'view.opened': {
      const { t: _, ...opened } = message;
      applyViewOpened(opened);
      break;
    }
    case 'view.closed':
      applyViewClosed(message.view, message.code);
      break;
    case 'image':
      applyPictures({ [message.slot]: message.path });
      break;
    case 'caret':
      applyCaret({ editable: message.editable, password: message.password });
      break;
    case 'power.count':
      applyPower(message.act, message.left);
      break;
    case 'phone':
      applyLock(message.locked);
      break;
    case 'arrived':
      // The first file from the PC is the moment at which a notice makes sense. Android asks only once.
      void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS!);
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

/** Asks for a live picture and resolves with its number. The native side adds what the phone can decode. */
export async function openPicture({ t, ...fields }: Extract<Request, { t: 'view.open' }>): Promise<number> {
  const result = JSON.parse(await NativeOpenDex.request(t, JSON.stringify(fields))) as { data: { view: number } };
  return result.data.view;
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

export const retryFile = (id: string): void => NativeOpenDex.outbox('retry', id);
export const cancelFile = (id: string): void => NativeOpenDex.outbox('cancel', id);

export const copy = (text: string): void => NativeOpenDex.copy(text);

type Mode = {
  /** Without the system's bars. */
  immersive: boolean;
  /** The screen stays on; ten minutes after the last touch it may go off after all. */
  awake: boolean;
  /** Nothing there is to be read, so without a touch the light goes down. */
  idle: boolean;
  /** Held against the phone's own rotation until the user has turned it that way. */
  orientation: 'auto' | 'landscape' | 'portrait';
};

/** How the window behaves; what is not named stays as it is. */
export function setMode(mode: Partial<Mode>): void {
  NativeOpenDex.setMode(JSON.stringify(mode));
}

/** Android's own question whether the tile may join the quick settings. */
export const addTile = (): void => NativeOpenDex.addTile();
