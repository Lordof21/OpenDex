import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import type { Message, Source } from '../protocol';

export type Kind = 'volume' | 'video';

/** A source and when it came, by the phone's own clock (`performance.now`). */
export type Item = Source & { got: number };

type Said = Omit<Extract<Message, { t: 'sources' }>, 't'>;

type Media = Omit<Said, 'items'> & {
  items: readonly Item[];
  /** What a volume key has just done, for the display. A new object each time. */
  key: { src: string; level: number } | null;
  /** What quick adjust turns, null while it is closed. */
  quick: Kind | null;
  /** While it is open: what is adjusted, and the order of the lists. A song that begins changes neither. */
  picked: Readonly<Record<Kind, string | null>>;
  order: Readonly<Record<Kind, readonly string[]>>;
  isListOpen: boolean;
  /** Fingers are adjusting: what the PC says meanwhile waits here. */
  isHeld: boolean;
  waiting: Said | null;
  /** A video whose new place the PC has not confirmed, as it was before. */
  before: Item | null;
};

const CLOSED = {
  quick: null, picked: { volume: null, video: null }, order: { volume: [], video: [] }, isListOpen: false,
  isHeld: false,
} as const;
const START: Media = { items: [], volume: null, video: null, key: null, waiting: null, before: null, ...CLOSED };
const KEY = 'quick.v1';

export const useMedia = create<Media>(() => START);

export function applySources(sources: Said, age = 0): void {
  if (useMedia.getState().isHeld) {
    useMedia.setState({ waiting: sources });
    return;
  }
  const got = performance.now() - age;
  useMedia.setState({ ...sources, items: sources.items.map((item) => ({ ...item, got })), waiting: null, before: null });
}

/** The PC says the same a moment later. Until then the screens go by what the key has done. */
export function applyKey(src: string, level: number): void {
  setLevel(src, level);
  useMedia.setState({ key: { src, level } });
}

const change = (src: string, next: (item: Item) => Item) =>
  useMedia.setState(({ items }) => ({ items: items.map((item) => (item.id === src ? next(item) : item)) }));

const setLevel = (src: string, level: number) => change(src, (item) => ({ ...item, level }));

/** Where an app's sound goes: shown at once, and the PC says the same when it has got there. */
export const setWhere = (src: string, where: NonNullable<Item['where']>): void => change(src, (item) => ({ ...item, where }));

/** Whose sound the three choices move: what is adjusted, or else what plays. */
export const movable = (kind: Kind) => (media: Media): Item | null =>
  [chosen(kind)(media), chosen('video')(media)].find((item) => item?.where !== undefined) ?? null;

// --- the lists ---

/** This PC and the phone as a whole. They stay in the list also while nobody knows how loud they are. */
const WHOLE: readonly string[] = ['pc:main', 'phone:media', 'phone:all'];

const rank = (item: Item): number => (WHOLE.includes(item.id) ? WHOLE.indexOf(item.id) : WHOLE.length);

/** What has a level of its own: the whole, then who plays, then the others. */
const volumes = (items: readonly Item[]): Item[] =>
  items.filter((item) => item.level !== null || WHOLE.includes(item.id))
    .sort((a, b) => rank(a) - rank(b) || Number(b.playing) - Number(a.playing));

/** Who plays, then who rests, and in each group the one that started last. */
const videos = (items: readonly Item[]): Item[] =>
  items.filter((item) => item.video !== null)
    .sort((a, b) => Number(b.playing) - Number(a.playing) || b.order - a.order);

const natural = { volume: volumes, video: videos } as const;

/** While quick adjust is open whoever is new comes last. Not for `useMedia` without `useShallow`: it is a new list. */
export const listOf = (kind: Kind) => ({ items, order }: Media): Item[] => {
  const place = (item: Item) => {
    const at = order[kind].indexOf(item.id);
    return at < 0 ? order[kind].length : at;
  };
  return natural[kind](items).sort((a, b) => place(a) - place(b));
};

/** The picked one, or what the PC means as long as nobody has picked: the PC's volume, the video that began last. */
export const chosen = (kind: Kind) => ({ items, picked, ...media }: Media): Item | null =>
  items.find((item) => item.id === picked[kind]) ?? items.find((item) => item.id === media[kind]) ?? null;

/** What the volume keys turn. */
export const volumeSource = (media: Media): Item | null => chosen('volume')(media);

/** The last video may go away while it is adjusted. */
export const shownKind = (media: Media): Kind | null =>
  media.quick === 'video' && chosen('video')(media) === null ? 'volume' : media.quick;

/** Where it is now. The two clocks are never compared: the PC says how old its place was when it told us. */
export function livePosition({ video, playing, got }: Item, now = performance.now()): number | null {
  if (video === null || video.pos === null) return null;
  const pos = video.pos + (playing ? Math.max(0, video.now - video.at) + now - got : 0);
  return video.len === null ? pos : Math.min(pos, video.len);
}

// --- quick adjust ---

/** Opens with what was turned last time. */
export function openQuick(): void {
  useMedia.setState((media) => ({
    quick: Storage.getItemSync(KEY) === 'video' ? 'video' : 'volume',
    picked: { volume: media.volume, video: media.video },
    order: { volume: volumes(media.items).map(({ id }) => id), video: videos(media.items).map(({ id }) => id) },
  }));
}

export function closeQuick(): void {
  hold(false);
  useMedia.setState(CLOSED);
}

export function setQuick(quick: Kind): void {
  useMedia.setState({ quick });
  Storage.setItemSync(KEY, quick);
}

export const pick = (kind: Kind, id: string): void =>
  useMedia.setState(({ picked }) => ({ picked: { ...picked, [kind]: id } }));

export const showList = (isListOpen: boolean): void => useMedia.setState({ isListOpen });

export function hold(isHeld: boolean): void {
  const { waiting } = useMedia.getState();
  useMedia.setState({ isHeld });
  if (!isHeld && waiting) applySources(waiting);
}

/** The fingers have lifted: the screens show the new value at once, and the PC says the same a moment later. */
export function adjusted(kind: Kind, src: string, value: number): void {
  if (kind === 'volume') {
    setLevel(src, Math.round(value));
    return;
  }
  const before = useMedia.getState().items.find((item) => item.id === src) ?? null;
  if (!before?.video || before.video.pos === null) return;   // a player that takes steps tells no place
  useMedia.setState({ before });
  const got = performance.now();
  change(src, (item) => ({ ...item, got, video: item.video && { ...item.video, pos: Math.round(value), at: 0, now: 0 } }));
}

/** The PC could not go there. */
export function takeBack(): void {
  const { before } = useMedia.getState();
  if (before) change(before.id, () => before);
  useMedia.setState({ before: null });
}
