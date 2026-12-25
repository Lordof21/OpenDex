import { useShallow } from 'zustand/react/shallow';
import { statusOf } from '../lib/statusModel';
import { useLink } from './link';
import { useTips } from './tips';

/** The present status. The round trip, which changes every second, is not part of it. */
export function useStatus() {
  const now = useLink(useShallow(({ link, reason, line, pc, pcs, state }) => ({ link, reason, line, pc, pcs, state })));
  const gestureTaken = useTips((tips) => tips.shortcut === 'seen');
  return { status: statusOf({ ...now, gestureTaken }), line: now.line };
}
