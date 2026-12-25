import { create } from 'zustand';
import type { LinkInfo, PcState } from '../protocol';

type LinkStore = LinkInfo & {
  /** What the PC last said about itself; it stays while the line is being repaired. */
  state: PcState | null;
};

const UNKNOWN: LinkStore = {
  link: 'IDLE',
  reason: null,
  line: null,
  rtt: null,
  pc: null,
  pcs: [],
  state: null,
};

export const useLink = create<LinkStore>(() => UNKNOWN);

export function applyLink(info: LinkInfo): void {
  // Another PC, or none: what the last one said is about someone else.
  const sameName = info.pc?.id === useLink.getState().pc?.id;
  useLink.setState(sameName ? info : { ...info, state: null });
}

export function applyState(state: PcState): void {
  useLink.setState({ state });
}

/** Whether a touch may do something on the PC now. */
export function canControl({ link, state }: Pick<LinkStore, 'link' | 'state'>): boolean {
  return link === 'CONNECTED' && state?.control === 'on' && state.lock === 'open';
}
