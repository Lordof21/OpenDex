import Storage from 'expo-sqlite/kv-store';
import { PixelRatio } from 'react-native';
import { create } from 'zustand';
import { openPicture, send } from '../bridge';
import type { Place } from '../lib/fit';
import { reasonOf, type Message, type PcWindow, type Reason } from '../protocol';
import { useLink } from './link';

type Opened = Omit<Extract<Message, { t: 'view.opened' }>, 't'>;

/** How a window is looked at. */
type Mode = {
  /** In the phone's own shape, which only a window that can be resized takes. */
  mobile: boolean;
  /** What a finger is. */
  input: 'mouse' | 'touch';
};

/**
 * The one live picture. `waiting`: the screen is not ready to ask; `opening`: the PC has been asked; `lost`: the line
 * broke, the last frame stays, and it is asked again.
 */
type Live = {
  /** What is looked at; null while the list is in front. */
  window: PcWindow | null;
  step: 'waiting' | 'opening' | 'live' | 'lost';
  mode: Mode;
  opened: Opened | null;
  /** The picture itself has come, and not only the word that it will. */
  hasFrame: boolean;
  /** Another window lies over it on the PC. A touch brings it to the front there. */
  isBehind: boolean;
  /** Its still picture, and where on the screen that was: the live one grows out of it. */
  poster: { path: string; from: Place } | null;
  /** Why the last one ended, when the user has not ended it. */
  refused: Reason | null;
};

const density = () => Math.round(PixelRatio.get() * 160);

const NONE = { window: null, step: 'waiting', opened: null, hasFrame: false, isBehind: false } as const;

export const useView = create<Live>(() => ({ ...NONE, mode: { mobile: false, input: 'mouse' }, poster: null, refused: null }));

export const isLooking = ({ window }: Live) => window !== null;

/** Counts what the PC has been asked for: an answer to an older question is about nothing on the screen. */
let turn = 0;
/** What the PC last said about a picture. It says so just before it answers with the number. */
let offered: Opened | null = null;
/** The size, in pixels, that the PC knows. */
let known = { w: 0, h: 0 };

/** From a card. A second touch while the first one opens is none. */
export function showView(window: PcWindow, poster: Live['poster']): void {
  if (isLooking(useView.getState())) return;
  useGlass.setState({ tenths: 10 });
  useView.setState({ ...NONE, window, mode: modeOf(window), poster, refused: null });
}

/** `w`, `h`: the glass that the picture may use, in pixels. */
export async function openView(w: number, h: number): Promise<void> {
  const { window, step, mode: { mobile } } = useView.getState();
  if (!window || step === 'opening' || step === 'live') return;
  const mine = ++turn;
  known = { w, h };
  useView.setState({ step: 'opening' });
  try {
    const what = window.id === 'screen' ? { kind: 'screen' as const } : { kind: 'window' as const, id: window.id };
    const view = await openPicture({
      t: 'view.open', ...what, w, h, density: density(), mobile });
    if (mine !== turn) {
      send({ t: 'view.close', view });         // the user has left meanwhile
    } else if (offered?.view === view) {
      useView.setState({ step: 'live', opened: offered, isBehind: false });
      const { mode } = useView.getState();
      if (mode.input !== offered.input || mode.mobile !== mobile) tellMode();
    } else {
      closeView('view_failed');
    }
  } catch (error) {
    if (mine !== turn) return;
    if (useLink.getState().link === 'CONNECTED') closeView(reasonOf(error));
    else loseView();
  }
}

export function applyViewOpened(opened: Opened): void {
  offered = opened;
}

export function applyViewClosed(view: number, code: Reason): void {
  if (useLens.getState().view === view) useLens.setState({ view: 0, refused: code });
  if (useView.getState().opened?.view !== view) return;
  if (code === 'lost') loseView();
  else closeView(code);
}

export function applyViewBehind(view: number, isBehind: boolean): void {
  if (useView.getState().opened?.view === view) useView.setState({ isBehind });
}

export function noteFrame(): void {
  useView.setState({ hasFrame: true });
}

/** The phone was turned. One message for one turn. */
export function resizeView(w: number, h: number): void {
  const { step, opened } = useView.getState();
  if (step !== 'live' || !opened || known.w === w && known.h === h) return;
  known = { w, h };
  useView.setState({ poster: null });          // the cards behind have other places now
  send({ t: 'view.resize', view: opened.view, w, h });
}

export function loseView(): void {
  if (!isLooking(useView.getState())) return;
  turn++;
  useView.setState({ step: 'lost' });
}

/** Back to the list. Without a reason it was the user. */
export function closeView(refused: Reason | null = null): void {
  const { window, step, opened } = useView.getState();
  if (!window) return;
  turn++;
  if (step === 'live' && opened) send({ t: 'view.close', view: opened.view });
  useView.setState({ ...NONE, refused });
}

// --- the picture on this glass ---

/** `tenths`: 10 is all of it. `presses`: of the button. ScreenView.java enlarges, and says how far it is. */
export const useGlass = create<{ tenths: number; presses: number }>(() => ({ tenths: 10, presses: 0 }));

export const pressGlass = () => useGlass.setState(({ presses }) => ({ presses: presses + 1 }));

/** True when this gesture of the picture only tells its size. */
export function noteGlass(name: string): boolean {
  const tenths = /^glass_(\d+)$/.exec(name)?.[1];
  if (tenths) useGlass.setState({ tenths: Number(tenths) });
  return tenths !== undefined;
}

// --- the lens ---

/** Over the pad while a finger rests there. A live picture too, but no window is looked at. `view` 0: not there yet. */
type Lens = { isHeld: boolean; view: number; refused: Reason | null };

const DOWN: Lens = { isHeld: false, view: 0, refused: null };

export const useLens = create<Lens>(() => DOWN);

let lensTurn = 0;

/** `w`, `h`: its size in pixels. */
export async function openLens(w: number, h: number): Promise<void> {
  const mine = ++lensTurn;
  useLens.setState({ ...DOWN, isHeld: true });
  try {
    const view = await openPicture({ t: 'view.open', kind: 'lens', w, h, density: density(), mobile: false });
    if (mine === lensTurn) useLens.setState({ view });
    else send({ t: 'view.close', view });      // the finger was faster
  } catch (error) {
    if (mine === lensTurn) useLens.setState({ refused: reasonOf(error) });
  }
}

export function closeLens(): void {
  const { isHeld, view } = useLens.getState();
  if (!isHeld) return;
  lensTurn++;
  if (view !== 0) send({ t: 'view.close', view });
  useLens.setState(DOWN);
}

// --- what the user has chosen, program by program ---

const KEY = 'views.v1';
const MOST = 100;

/** The program that was chosen for last is at the end. */
let choices: ReadonlyMap<string, Partial<Mode>> = new Map();

export function hydrateViews(): void {
  try {
    choices = new Map(Object.entries(JSON.parse(Storage.getItemSync(KEY) ?? '{}') as Record<string, Partial<Mode>>));
  } catch {
    choices = new Map();                       // cut short: the rule below is a good beginning
  }
}

/**
 * A window stays as it is on the PC until the user asks for the phone's shape. There a finger is a finger, and anywhere else a
 * mouse, unless the user wants it otherwise.
 */
function modeOf({ app, resizable }: PcWindow): Mode {
  const chosen = choices.get(app);
  const mobile = resizable && (chosen?.mobile ?? false);
  return { mobile, input: chosen?.input ?? (mobile ? 'touch' : 'mouse') };
}

/** From the strip. Counts for this program from now on. */
export function setViewMode(change: Partial<Mode>): void {
  const { window } = useView.getState();
  if (!window) return;
  const { app } = window;
  const others = [...choices].filter(([name]) => name !== app).slice(1 - MOST);
  choices = new Map([...others, [app, { ...choices.get(app), ...change }]]);
  Storage.setItemSync(KEY, JSON.stringify(Object.fromEntries(choices)));
  useView.setState({ mode: modeOf(window) });
  tellMode();
}

function tellMode(): void {
  const { step, opened, mode } = useView.getState();
  if (step === 'live' && opened) send({ t: 'view.set', view: opened.view, ...mode });
}
