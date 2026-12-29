import { create } from 'zustand';
import type { Message, PcWindow } from '../protocol';

export type Devret = Omit<Extract<Message, { t: 'devret' }>, 't'>;

type Pc = {
  /** What is open on the PC, the whole screen first. Null until the PC has said so for the first time. */
  windows: readonly PcWindow[] | null;
  /** The window that the user wants to do something with. */
  picked: string | null;
  /** The phone's apps that OpenDeX has open. Null until the PC has said so for the first time. */
  devret: Devret | null;
  /** The path of the last picture, by its slot. */
  pictures: Readonly<Record<string, string>>;
};

export const usePcStore = create<Pc>(() => ({ windows: null, picked: null, devret: null, pictures: {} }));

const slotsOf = (id: string) => [`win:${id}`, `icon:${id}`];

/** The pictures of windows that are gone go with them: Windows gives their numbers away again. */
export function applyWindows(windows: readonly PcWindow[]): void {
  const now = new Set(windows.map(({ id }) => id));
  usePcStore.setState((pc) => {
    const pictures = { ...pc.pictures };
    for (const { id } of pc.windows ?? []) {
      if (!now.has(id)) for (const slot of slotsOf(id)) delete pictures[slot];
    }
    return { windows, pictures, picked: pc.picked !== null && now.has(pc.picked) ? pc.picked : null };
  });
}

export function pickWindow(id: string | null): void {
  usePcStore.setState({ picked: id });
}

export const pickedWindow = ({ windows, picked }: Pc) => windows?.find(({ id }) => id === picked) ?? null;

export function applyDevret(devret: Devret): void {
  usePcStore.setState({ devret });
}

/** All that the native side has kept, or one that has just come. */
export function applyPictures(pictures: Pc['pictures']): void {
  usePcStore.setState((pc) => ({ pictures: { ...pc.pictures, ...pictures } }));
}

/** Another PC, or none: its windows are not ours. */
export function forgetWindows(): void {
  usePcStore.setState({ windows: null, picked: null, devret: null });
}
