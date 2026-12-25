import { create } from 'zustand';
import type { Message, Source } from '../protocol';

type Media = Omit<Extract<Message, { t: 'sources' }>, 't'> & {
  /** What a volume key has just done, for the display. A new object each time. */
  key: { src: string; level: number } | null;
};

const START: Media = { items: [], volume: null, video: null, key: null };

export const useMedia = create<Media>(() => START);

export function applySources(sources: Omit<Media, 'key'>): void {
  useMedia.setState(sources);
}

/** The PC says the same a moment later. Until then the screens go by what the key has done. */
export function applyKey(src: string, level: number): void {
  useMedia.setState(({ items }) => ({
    items: items.map((item) => (item.id === src ? { ...item, level } : item)),
    key: { src, level },
  }));
}

/** What the volume means as long as the user has picked nothing else. */
export const volumeSource = ({ items, volume }: Media): Source | null =>
  items.find((item) => item.id === volume) ?? null;
