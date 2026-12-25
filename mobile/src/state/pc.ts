import { create } from 'zustand';
import type { Message } from '../protocol';

type Devret = Omit<Extract<Message, { t: 'devret' }>, 't'>;

type Pc = {
  /** The phone's apps that OpenDeX has open. Null until the PC has said so for the first time. */
  devret: Devret | null;
  /** The path of the last picture, by its slot. */
  pictures: Readonly<Record<string, string>>;
};

export const usePcStore = create<Pc>(() => ({ devret: null, pictures: {} }));

export function applyDevret(devret: Devret): void {
  usePcStore.setState({ devret });
}

/** All that the native side has kept, or one that has just come. */
export function applyPictures(pictures: Pc['pictures']): void {
  usePcStore.setState((pc) => ({ pictures: { ...pc.pictures, ...pictures } }));
}

/** Another PC, or none: its windows are not ours. */
export function forgetWindows(): void {
  usePcStore.setState({ devret: null });
}
