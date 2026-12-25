import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** Something that was shared with a PC. The native side makes the list (files/Item.java) and keeps it for a week. */
export type Sent = {
  id: string;
  name: string;
  /** -1 until somebody knows. */
  size: number;
  kind: 'file' | 'text' | 'link';
  /** `ASK`: it has waited for a day, and the user is asked whether it is still wanted. */
  state: 'QUEUED' | 'SENDING' | 'DONE' | 'ASK' | 'FAILED';
  /** With `FAILED`: a name of the protocol, or `phone_full`. */
  code: string;
  /** When it got its state. */
  time: number;
  sent: number;
};

type Files = {
  /** The newest first. */
  items: readonly Sent[];
  /** When the user last looked. */
  seen: number;
};

const KEY = 'files.seen';

export const useFiles = create<Files>(() => ({ items: [], seen: 0 }));

export function hydrateFiles(): void {
  useFiles.setState({ seen: Number(Storage.getItemSync(KEY)) || 0 });
}

export function applyFiles(json: string): void {
  useFiles.setState({ items: (JSON.parse(json) as Sent[]).reverse() });
}

export function lookedAtFiles(): void {
  const seen = Date.now();
  useFiles.setState({ seen });
  Storage.setItemSync(KEY, String(seen));
}

/** Whether something has ended or asks since the user last looked. */
export const hasNews = ({ items, seen }: Files): boolean =>
  items.some(({ state, time }) => time > seen && (state === 'DONE' || state === 'ASK' || state === 'FAILED'));
