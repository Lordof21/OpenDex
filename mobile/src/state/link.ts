import { create } from 'zustand';
import type { LinkInfo, PcState } from '../protocol';

type LinkStore = LinkInfo & {
  /** What the PC last said about itself; it stays while the line is being repaired. */
  state: PcState | null;
  /** What the last click on the pad went into. Null while the PC is not there, and until the first click. */
  caret: { editable: boolean; password: boolean } | null;
};

const UNKNOWN: LinkStore = {
  link: 'IDLE',
  reason: null,
  line: null,
  rtt: null,
  pc: null,
  pcs: [],
  state: null,
  caret: null,
};

export const useLink = create<LinkStore>(() => UNKNOWN);

export function applyLink(info: LinkInfo): void {
  // Another PC, or none: what the last one said is about someone else.
  const sameName = info.pc?.id === useLink.getState().pc?.id;
  useLink.setState({
    ...info,
    ...(sameName ? null : { state: null }),
    ...(info.link === 'CONNECTED' && sameName ? null : { caret: null }),
  });
}

export function applyState(state: PcState): void {
  useLink.setState({ state });
}

export function applyCaret(caret: LinkStore['caret']): void {
  useLink.setState({ caret });
}

/** Whether a touch may do something on the PC now. */
export function canControl({ link, state }: Pick<LinkStore, 'link' | 'state'>): boolean {
  return link === 'CONNECTED' && state?.control === 'on' && state.lock === 'open';
}
