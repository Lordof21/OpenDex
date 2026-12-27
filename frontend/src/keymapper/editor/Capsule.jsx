// The editor's one body (the phone app's dock, on the desktop): at rest a capsule with what one can add, and out of it grow the panel of the
// point that was touched and the panel of the whole layout. One spring moves it, so it can turn round at any moment.
//
// The body itself never scrolls: while it changes shape, the old content is still in it, and a scrollbar would come and go with it. What may be
// too long for a low window scrolls inside its panel (parts.jsx `Scroll`), under a header that stays.
//
// It gets out of the way: to the upper edge when it would cover the point it belongs to (at rest: more points than up there), and it fades
// while something is dragged.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { cn } from '../../lib/utils.js';
import { DUR, springSnappy } from '../../ui/motion.js';

const PANEL_W = 420;
const GAP = 12;

/** Where it is (`from`), unless that would cover `point` (the middle of what must stay in sight, in the box's px) and the other edge would not. */
export function edgeFor({ box, point, height, headerOpen = false, from = 'bottom' }) {
  if (!point || !(box.h > 0)) return from;
  const beside = Math.abs(point.x - box.w / 2) > PANEL_W / 2 + 40;
  const underneath = point.y > box.h - height - GAP - 28;
  const onTop = point.y < height + GAP + (headerOpen ? 40 : 0) + 28;
  if (beside || underneath === onTop) return from;
  return underneath ? 'top' : 'bottom';
}

/** What fades out is gone for the mouse, the keyboard and a screen reader at once. */
function Content({ children }) {
  const isHere = useIsPresent();
  return <div aria-hidden={isHere ? undefined : true} inert={isHere ? undefined : ''}>{children}</div>;
}

/** At rest it belongs to no point: it lies where fewer of them are under it. `points`: their middles, in the box's px. */
export function restingEdge({ box, points, size, headerOpen = false }) {
  if (!(box.h > 0)) return 'bottom';
  const under = (top) => points.filter((p) => Math.abs(p.x - box.w / 2) < size.w / 2 + 20 && p.y > top - 24 && p.y < top + size.h + 24).length;
  return under(box.h - GAP - size.h) > under(headerOpen ? 48 : GAP) ? 'top' : 'bottom';
}

const NONE = Object.freeze([]);

export function Capsule({ view, wide, box, points = NONE, point, headerOpen, away, lead, children }) {
  const reduce = useReducedMotion();
  const ref = useRef(null);
  const [edge, setEdge] = useState('bottom');
  useLayoutEffect(() => {
    if (away) return;                      // it does not jump while the point is on its way
    const size = { w: ref.current?.offsetWidth || 0, h: ref.current?.offsetHeight || 0 };
    setEdge((from) => (wide ? edgeFor({ box, point, height: size.h, headerOpen, from }) : restingEdge({ box, points, size, headerOpen })));
  }, [view, wide, box, point, points, headerOpen, away]);
  const top = edge === 'top';
  const maxHeight = box.h > 0 ? box.h - 24 - (headerOpen ? 40 : 0) : undefined;
  return (
    <div className={cn('pointer-events-none absolute inset-x-0 z-50 flex flex-col items-center gap-2 px-2', top ? (headerOpen ? 'top-12' : 'top-3') : 'bottom-3')}>
      {lead}
      <motion.div
        ref={ref}
        layout={!reduce}
        data-workbench-chrome=""
        data-testid="keymap-capsule"
        data-edge={edge}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
        animate={{ opacity: away ? 0.15 : 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
        transition={{ ...springSnappy, opacity: { duration: DUR.fast } }}
        style={{ borderRadius: 26, width: wide ? Math.min(PANEL_W, box.w > 0 ? box.w - 16 : PANEL_W) : undefined, maxHeight, '--body-max': maxHeight ? `${maxHeight}px` : '100vh' }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={cn('pointer-events-auto max-w-full border border-border/70 text-popover-foreground overflow-hidden shadow-window frost select-none', away && 'pointer-events-none')}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={view}
            layout={reduce ? false : 'position'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: DUR.base, delay: 0.05 } }}
            exit={{ opacity: 0, transition: { duration: DUR.instant } }}
            className={wide ? 'p-3' : 'p-1'}
          >
            <Content>{children}</Content>
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

export default Capsule;
