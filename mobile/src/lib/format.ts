/** Numbers as they are read. The two for a sliding finger also run on the UI thread. */

const two = (part: number): string => {
  'worklet';
  return part < 10 ? `0${part}` : `${part}`;
};

/** `42:10`, and from an hour on `1:02:03`. */
export function clock(ms: number): string {
  'worklet';
  const seconds = Math.floor(Math.max(0, ms) / 1_000);
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = two(seconds % 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${rest}` : `${minutes}:${rest}`;
}

/** `+1:24`, `-0:40`, and `0:00` without a sign. */
export function signed(ms: number): string {
  'worklet';
  const whole = Math.trunc(ms / 1_000);
  return whole === 0 ? '0:00' : `${whole < 0 ? '-' : '+'}${clock(Math.abs(whole) * 1_000)}`;
}
