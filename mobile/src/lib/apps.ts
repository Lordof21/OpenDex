import type { PcState } from '../protocol';
import type { Devret } from '../state/pc';

/** How the phone's apps stand with OpenDeX on the PC. `closed`: it does not run there; `unknown`: the PC has not said yet. */
export type Apps = 'on' | 'connecting' | 'off' | 'closed' | 'other' | 'unknown';

/** An older PC does not say it in its state, only with the list of apps. */
export function appsOf(state: PcState | null, devret: Pick<Devret, 'phone'> | null): Apps {
  if (state === null) return 'unknown';
  if (state.opendex === 'off') return 'closed';
  switch (state.phone) {
    case 'none': return 'off';
    case 'other': return 'other';
    case 'connecting': case 'waiting_permission': return 'connecting';
    case undefined: break;
    default: return 'on';
  }
  if (devret === null) return 'unknown';
  return devret.phone === 'this' ? 'on' : devret.phone === 'other' ? 'other' : 'off';
}

export const isOnPc = (apps: Apps): boolean => apps === 'on' || apps === 'connecting';
