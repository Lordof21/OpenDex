/** Where a sheet from below can stand. Lengths in dp; a place is how far it is pushed down. Runs on the UI thread as well. */

/** Of the window that is seen of it: all, the middle, and only its head and the first rows. */
const PARTS = [1, 0.62, 0.3] as const;
const NEARLY = 0.08;         // of the window: two places nearer than that are one
const AHEAD_S = 0.18;        // a finger that lets go throws it this much further

/** From the uppermost one, which is always 0, downwards. `height` is the sheet's own. */
export function stopsFor(height: number, window: number): number[] {
  'worklet';
  const stops = [0];
  for (const part of PARTS) {
    const place = height - window * part;
    if (place - stops[stops.length - 1]! > window * NEARLY) stops.push(place);
  }
  return stops;
}

/** Where it opens: in the middle, or with all of it when there is no more than that. */
export function opensAt(height: number, window: number): number {
  'worklet';
  return height - window * PARTS[1] > window * NEARLY ? 1 : 0;
}

/** Where a sheet comes to rest that is let go at `down` with this speed (dp a second): the number of the stop, or -1 when it leaves. */
export function restOf(down: number, speed: number, stops: readonly number[], height: number): number {
  'worklet';
  const aim = down + speed * AHEAD_S;
  let best = -1;
  let least = Math.abs(height - aim);
  if (aim > height) return -1;
  for (let index = 0; index < stops.length; index++) {
    const far = Math.abs(stops[index]! - aim);
    if (far <= least) {
      least = far;
      best = index;
    }
  }
  return best;
}
