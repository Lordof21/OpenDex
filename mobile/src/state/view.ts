import { PixelRatio } from 'react-native';
import { create } from 'zustand';
import { openPicture, send } from '../bridge';
import type { Place } from '../lib/fit';
import { reasonOf, type Message, type PcWindow, type Reason } from '../protocol';
import { useLink } from './link';

type Opened = Omit<Extract<Message, { t: 'view.opened' }>, 't'>;

/**
 * The one live picture. `waiting`: the screen is not ready to ask; `opening`: the PC has been asked; `lost`: the line
 * broke, the last frame stays, and it is asked again.
 */
type Live = {
  /** What is looked at; null while the list is in front. */
  window: PcWindow | null;
  step: 'waiting' | 'opening' | 'live' | 'lost';
  opened: Opened | null;
  /** The picture itself has come, and not only the word that it will. */
  hasFrame: boolean;
  /** Its still picture, and where on the screen that was: the live one grows out of it. */
  poster: { path: string; from: Place } | null;
  /** Why the last one ended, when the user has not ended it. */
  refused: Reason | null;
};

export const useView = create<Live>(() => (
  { window: null, step: 'waiting', opened: null, hasFrame: false, poster: null, refused: null }));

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
  useView.setState({ window, step: 'waiting', opened: null, hasFrame: false, poster, refused: null });
}

/** `w`, `h`: the glass that the picture may use, in pixels. */
export async function openView(w: number, h: number): Promise<void> {
  const { window, step } = useView.getState();
  if (!window || step === 'opening' || step === 'live') return;
  const mine = ++turn;
  known = { w, h };
  useView.setState({ step: 'opening' });
  try {
    const what = window.id === 'screen' ? { kind: 'screen' as const } : { kind: 'window' as const, id: window.id };
    const view = await openPicture({
      t: 'view.open', ...what, w, h, density: Math.round(PixelRatio.get() * 160), mobile: window.resizable });
    if (mine !== turn) send({ t: 'view.close', view });   // the user has left meanwhile
    else if (offered?.view === view) useView.setState({ step: 'live', opened: offered });
    else closeView('view_failed');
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
  if (useView.getState().opened?.view !== view) return;
  if (code === 'lost') loseView();
  else closeView(code);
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
  useView.setState({ window: null, step: 'waiting', opened: null, hasFrame: false, refused });
}
