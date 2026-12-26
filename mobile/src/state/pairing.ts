import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { leavePairing, pairFromLink } from '../bridge';
import { reasonOf, type Reason } from '../protocol';

/** A pairing that a QR code on the PC's screen started. */
type Pairing =
  | { step: 'none' }
  | { step: 'confirm'; url: string }
  | { step: 'asking'; digits: string | null }
  | { step: 'failed'; reason: Reason };

const NONE: Pairing = { step: 'none' };
const KEY = 'pair.last';

export const usePairing = create<{ now: Pairing }>(() => ({ now: NONE }));
const become = (now: Pairing) => usePairing.setState({ now });

let turn = 0;

/**
 * Android opens the app with such a link, and brings the same one again when the app returns from the list of recent
 * apps. `isScanned`: the user has just read it with the app itself, so the same one again is meant. A link that was not
 * can come from any web page and any app, and the PC behind it agrees with itself: then the user is asked here first.
 */
export async function onPairUrl(url: string | null | undefined, isScanned = false): Promise<void> {
  if (!url?.startsWith('opendex://pair')) return;
  const mark = url.slice(-12);              // enough to know it again, and nothing that could be used
  if (!isScanned && Storage.getItemSync(KEY) === mark) return;
  Storage.setItemSync(KEY, mark);
  if (isScanned) return pairWith(url);
  turn += 1;
  leavePairing();                           // a newer link ends the older one
  become({ step: 'confirm', url });
}

export async function pairWith(url: string): Promise<void> {
  const mine = ++turn;
  become({ step: 'asking', digits: null });
  const end = (now: Pairing) => {
    if (mine === turn) become(now);         // otherwise a newer link or the user has ended this one
  };
  try {
    await pairFromLink(url);
    end(NONE);
  } catch (error) {
    end({ step: 'failed', reason: reasonOf(error) });
  }
}

export function applyDigits(digits: string): void {
  if (usePairing.getState().now.step === 'asking') become({ step: 'asking', digits });
}

export function stopPairing(): void {
  turn += 1;
  leavePairing();
  become(NONE);
}
