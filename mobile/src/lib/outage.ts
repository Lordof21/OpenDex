import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LinkInfo, PcState, Reason } from '../protocol';

/** Counted from the moment the PC was lost; attempts in between do not begin it anew. */
export const LONG_MS = 30_000;
/** A line that comes and goes within this has not come back. */
export const STEADY_MS = 3_000;
/** Then the steps to go through by hand. */
export const HELP_MS = 5 * 60_000;

/** Where waiting would tell nothing new, or somebody has to do something first. */
const SURE = new Set<Reason>(['no_network', 'pc_asleep', 'pc_off', 'cut', 'unknown_phone']);

type Link = Pick<LinkInfo, 'link' | 'reason'> & { isEnded: boolean };

/** What the screen is about: the PC cannot be reached, or the user has ended it. */
export type Outage = { kind: 'gone' | 'ended'; reason: Reason | null; since: number };

/** After how long this is worth the whole screen; null for never. */
export function patience({ link, reason, isEnded }: Link, since: number, now: number): number | null {
  if (link === 'IDLE') return isEnded ? 0 : null;       // otherwise only the app was away
  if (link === 'CONNECTED' || link === 'UNPAIRED') return null;
  if (link === 'WAITING' && reason && SURE.has(reason)) return 0;
  return Math.max(0, since + LONG_MS - now);
}

/** Null while there is nothing to say on a whole screen. Once there, it stays until the line has stood for a moment. */
export function useOutage({ link, reason, isEnded }: Link): Outage | null {
  const [outage, setOutage] = useState<Outage | null>(null);
  const since = useRef<number | null>(null);

  useEffect(() => {
    if (link === 'UNPAIRED' || link === 'IDLE') {
      since.current = null;
      setOutage(link === 'IDLE' && isEnded ? { kind: 'ended', reason: null, since: Date.now() } : null);
      return undefined;
    }
    if (link === 'CONNECTED') {
      const steady = setTimeout(() => {
        since.current = null;
        setOutage(null);
      }, STEADY_MS);
      return () => clearTimeout(steady);
    }
    const begun = since.current ??= Date.now();
    const show = () => {
      if (AppState.currentState === 'background') return;
      // While it is tried again there is no reason; the last one still holds.
      setOutage((before) => ({ kind: 'gone', since: begun, reason: reason ?? before?.reason ?? null }));
    };
    const wait = patience({ link, reason, isEnded }, begun, Date.now())!;
    if (wait === 0) {
      show();
      return undefined;
    }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [link, reason, isEnded]);
  // Already on the screen: a new reason is news at once.
  useEffect(() => {
    if (reason) setOutage((before) => before && { ...before, kind: 'gone', reason });
  }, [reason]);
  return outage;
}

export type Step = { name: 'net' | 'way' | 'app' | 'windows'; is: 'ok' | 'broken' | 'unknown' };

/** From the phone outwards. What lies behind the first one that is broken nobody knows. */
export function stepsOf(reason: Reason | null, state: PcState | null): Step[] {
  const broken = reason === 'no_network' ? 0 : reason === 'cut' || reason === 'unknown_phone' || reason === 'busy' ? 2 : 1;
  const names: Step['name'][] = ['net', 'way', 'app'];
  // Whoever only uses the touchpad has never heard of the windows.
  if (state?.phone && state.phone !== 'none' && state.phone !== 'other') names.push('windows');
  return names.map((name, at) => ({ name, is: at < broken ? 'ok' : at === broken ? 'broken' : 'unknown' }));
}
