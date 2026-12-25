import NativeOpenDex from './native/NativeOpenDex';
import { parseLink, parseMessage, type LinkInfo, type Outgoing } from './protocol';
import { applyLink, applyState } from './state/link';

/** The only TypeScript file that touches the native module. Nothing here writes a message into a log. */

export type Snapshot = {
  /** The panel's real pixels per inch, for lengths in millimetres. */
  screen: { xdpi: number; ydpi: number };
  app: { version: number; sdk: number; brand: string };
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
  const subscriptions = [NativeOpenDex.onLink(onLink), NativeOpenDex.onMessage(onMessage)];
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
  }
}

/** Sent and forgotten; dropped while the PC is not there. */
export function send({ t, ...fields }: Outgoing): void {
  NativeOpenDex.send(t, JSON.stringify(fields));
}

/** How the window behaves: without the system's bars, and with a screen that stays on. */
export function setMode(mode: { immersive: boolean; awake: boolean }): void {
  NativeOpenDex.setMode(JSON.stringify(mode));
}
