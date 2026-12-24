// "Being opened": the ring around an app's icon and the line that says so when it takes longer than a moment.
import { useEffect, useState } from 'react';
import { useWindowStore } from './windowStore.js';
import { cn } from '../lib/utils.js';

export const SAY_AFTER_MS = 1_000;      // quicker than this is not worth a sentence
export const LOCK_HINT_AFTER_MS = 10_000; // the app may be waiting behind the phone's lock

/** A turning ring over the icon it is placed in (a positioned parent), while `pkg` is being opened. */
export function OpeningRing({ pkg, className }) {
  const opening = useWindowStore((s) => Boolean(s.openingApps[pkg]));
  if (!opening) return null;
  return (
    <span
      aria-hidden="true"
      data-testid="opening-ring"
      className={cn('pointer-events-none absolute -inset-1 z-10 animate-spin rounded-full border-2 border-primary/25 border-t-primary', className)}
    />
  );
}

/** The apps being opened for longer than a moment: [{ pkg, name, long }]. */
export function useSlowOpenings() {
  const opening = useWindowStore((s) => s.openingApps);
  const [now, setNow] = useState(0);
  const waiting = Object.keys(opening).length > 0;
  useEffect(() => {
    if (!waiting) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [waiting]);
  return Object.entries(opening)
    .filter(([, o]) => now - o.at >= SAY_AFTER_MS)
    .map(([pkg, o]) => ({ pkg, name: o.name, long: now - o.at >= LOCK_HINT_AFTER_MS }));
}
