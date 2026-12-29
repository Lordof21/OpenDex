import { PermissionsAndroid } from 'react-native';
import NativeOpenDex from './native/NativeOpenDex';
import { parseLink, parseMessage, type LinkInfo, type Outgoing, type Request } from './protocol';
import { appsOf, isOnPc } from './lib/apps';
import { applyFiles } from './state/files';
import { applyCaret, applyLink, applyPower, applyState, useLink } from './state/link';
import { applyKey, applySources } from './state/media';
import { applyDigits } from './state/pairing';
import { applyDevret, applyPictures, applyWindows, forgetWindows } from './state/pc';
import { usePcStore } from './state/pc';
import { useSettings } from './state/settings';
import { applyLock } from './state/tab';
import { count } from './state/tips';
import { applyViewBehind, applyViewClosed, applyViewOpened, closeView } from './state/view';

/** The only TypeScript file that touches the native module. Nothing here writes a message into a log. */

export type Snapshot = {
  /** The panel's real pixels per inch, for lengths in millimetres. */
  screen: { xdpi: number; ydpi: number };
  /** `off_home`: OpenDeX could be put on the home screen and is not there. `waits`: the PC may call it from the background. */
  app: { version: number; sdk: number; brand: string; model: string; off_home: boolean; waits: boolean };
  /** Packets of motion since the app started, and how many microseconds the last ones waited. */
  motion: { count: number; p50: number; p95: number };
};

type Whole = Snapshot & { link: unknown; state: unknown; sources?: object | null; sources_age?: number; pictures: Record<string, string>; locked: boolean };

/** What the native side knows by itself. The text comes from our own module, so its shape is taken for granted. */
export function snapshot(): Snapshot {
  return JSON.parse(NativeOpenDex.snapshot()) as Whole;
}

/** Fills the stores and keeps them current until the returned function is called. */
export function startBridge(): () => void {
  // Listening first and reading second: whatever happens in between is heard twice instead of not at all.
  const subscriptions = [
    NativeOpenDex.onLink(onLink), NativeOpenDex.onMessage((json) => onMessage(json)), NativeOpenDex.onVolume(onVolume),
    NativeOpenDex.onFiles(applyFiles),
  ];
  NativeOpenDex.outbox('list', '');
  const { link, state, sources, sources_age: age = 0, pictures, locked } = JSON.parse(NativeOpenDex.snapshot()) as Whole;
  applyLock(locked);
  applyPictures(pictures);
  onLink(JSON.stringify(link));
  if (state !== null) onMessage(JSON.stringify({ ...state, t: 'state' }));
  if (sources) onMessage(JSON.stringify(sources), age);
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

/** `age`: how many milliseconds ago it came. */
function onMessage(json: string, age = 0): void {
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
      applySources(sources, age);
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
    case 'view.behind':
      applyViewBehind(message.view, message.on);
      break;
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
      askForNotices();   // unanswered so far: Android itself stops asking after two refusals
      break;
    case 'digits':
      applyDigits(message.code);
      break;
  }
}

/** For the notice about the running session, and the one about a file that has come. */
export function askForNotices(): void {
  void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS!);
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

/** OpenDeX on the PC takes this phone again. Only for a PC that says `phone` in its state. */
export const connectApps = (): Promise<void> => request({ t: 'opendex.repair' });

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
/**
 * Until the user connects again. `control`: the touchpad and the PC's screen; `apps`: the phone's windows on the PC; `all`: both;
 * `quit`: both, and the PC cannot call the app until it is opened by hand.
 */
export function disconnect(what: 'all' | 'control' | 'apps' | 'quit'): void {
  const { state } = useLink.getState();
  if (what === 'apps') useLink.setState({ keepsApps: false });
  else useLink.setState({ isEnded: true, keepsApps: what === 'control' && isOnPc(appsOf(state, usePcStore.getState().devret)) });
  NativeOpenDex.disconnect(what);
}
/** Resolves when the packets are out; whether the PC wakes up shows by itself. */
export const wake = (): Promise<void> => NativeOpenDex.wake();
export const forgetPc = (id: string): Promise<void> => NativeOpenDex.forgetPc(id);
export const pairFromLink = (url: string): Promise<void> => NativeOpenDex.pairFromLink(url);
export const leavePairing = (): void => NativeOpenDex.leavePairing();
/** Whether the app connects by itself when the PC calls, also from the background. */
export const setWaits = (on: boolean): void => NativeOpenDex.setWaits(on);
/** A page of Android's own settings. */
export const openSettings = (page: 'network' | 'general'): void => NativeOpenDex.openSettings(page);

/** This app's language in Android's own settings; null for the phone's. From Android 13 on. */
export const setAndroidLanguage = (language: string | null): void => NativeOpenDex.setLanguage(language ?? '');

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
  /** The first swipe from the side goes back, although the bars are hidden. */
  back: boolean;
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

/** The launcher's question whether OpenDeX may be put on the home screen. */
export const addShortcut = (): void => NativeOpenDex.addShortcut();
