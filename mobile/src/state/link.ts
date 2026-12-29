import { create } from 'zustand';
import type { LinkInfo, PcState } from '../protocol';

type LinkStore = LinkInfo & {
  /** What the PC last said about itself; it stays while the line is being repaired. */
  state: PcState | null;
  /** What the last click on the pad went into. Null while the PC is not there, and until the first click. */
  caret: { editable: boolean; password: boolean } | null;
  /** What the PC is about to do, and in how many seconds. */
  countdown: { act: 'lock' | 'sleep'; left: number } | null;
  /** The user has pressed "Disconnect" here, and nothing has been tried since. */
  isEnded: boolean;
  /** Then the phone's windows on the PC have been left as they are. */
  keepsApps: boolean;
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
  countdown: null,
  isEnded: false,
  keepsApps: false,
};

export const useLink = create<LinkStore>(() => UNKNOWN);

export function applyLink(info: LinkInfo): void {
  // Another PC, or none: what the last one said is about someone else.
  const sameName = info.pc?.id === useLink.getState().pc?.id;
  useLink.setState({
    ...info,
    ...(info.link === 'IDLE' || info.link === 'CONNECTED' ? null : { isEnded: false }),
    ...(sameName ? null : { state: null }),
    ...(info.link === 'CONNECTED' && sameName ? null : { caret: null, countdown: null }),
  });
}

export function applyState(state: PcState): void {
  useLink.setState({ state });
}

export function applyCaret(caret: LinkStore['caret']): void {
  useLink.setState({ caret });
}

/** The PC counts; 0 is done and -1 is called off. */
export function applyPower(act: 'lock' | 'sleep', left: number): void {
  useLink.setState({ countdown: left > 0 ? { act, left } : null });
}

/** Whether a touch may do something on the PC now. */
export function canControl({ link, state }: Pick<LinkStore, 'link' | 'state'>): boolean {
  return link === 'CONNECTED' && state?.control === 'on' && state.lock === 'open';
}
