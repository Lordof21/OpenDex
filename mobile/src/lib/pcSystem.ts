import type { PcState } from '../protocol';

/** What differs between the systems that a PC may have. One that does not say has Windows, and offers everything. */
export type PcSystem = 'windows' | 'macos' | 'linux';
export type Ability = 'windows' | 'arrange' | 'touch' | 'feel';
export type Need = 'input' | 'screen';

type State = Pick<PcState, 'os' | 'can' | 'needs'> | null;

export const systemOf = (state: State): PcSystem =>
  state?.os === 'macos' || state?.os === 'linux' ? state.os : 'windows';

/** Whether a button for it makes sense. */
export const offers = (state: State, what: Ability): boolean => state?.can?.includes(what) ?? true;

/** Whether somebody at the PC has to allow something first. */
export const misses = (state: State, what: Need): boolean => state?.needs?.includes(what) ?? false;
