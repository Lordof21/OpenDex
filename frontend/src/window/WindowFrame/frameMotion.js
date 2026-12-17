import { TASKBAR_H, awaitingFrameBox } from '../windowStore.js';
const SMOOTH_CONTRACT_SPRING = {
  type: 'spring',
  stiffness: 210,
  damping: 24,
  mass: 0.85,
  restDelta: 0.5,
};

/** Where the frame is drawn now and how it gets there: target geometry, spring or instant, and the style that goes with it. */
export function frameMotion({ win, isPip, viewportSize, isDragging, isSettling, effectiveZIndex }) {
  const trans = win.pendingResizeTransition;
  const isAwaitingFrame = Boolean(trans?.isAwaitingFirstFrame);
  const pendingFrom = trans?.from;
  const pendingTo = trans?.to;
  const isTransitionAnimating = Boolean(trans?.isAnimating);
  // While awaiting the first frame of the new size the window shows awaitingFrameBox: its START box with the dashed
  // ghost at the target (default), or — Anında Boyutlandır — the target box at once, no ghost. Once the frame arrives
  // (isAwaitingFirstFrame: false), Framer Motion spring-animates to the new geometry (zero distance when instant).
  const awaitingBox = awaitingFrameBox(trans);

  const targetGeometry = isPip
    ? {
        width: '100vw',
        height: '100vh',
        x: 0,
        y: 0,
        borderRadius: 0,
      }
    : awaitingBox
      ? {
          width: awaitingBox.w,
          height: awaitingBox.h,
          x: awaitingBox.x,
          y: awaitingBox.y,
          borderRadius: awaitingBox.borderRadius ?? (win.maximized ? 0 : 7),
        }
      : win.fullscreen
        ? {
            width: viewportSize.w,
            height: viewportSize.h,
            x: 0,
            y: 0,
            borderRadius: 0,
          }
        : win.maximized
          ? {
              width: viewportSize.w,
              height: Math.max(100, viewportSize.h - TASKBAR_H),
              x: 0,
              y: 0,
              borderRadius: 0,
            }
          : {
              width: win.w || 480,
              height: win.h || 780,
              x: win.x ?? 80,
              y: win.y ?? 60,
              borderRadius: 7,
            };

  // Framer Motion Transition Contract:
  // - Manual drag repositioning -> duration: 0 (instant drop, absolutely NO spring bounce or lag on x, y)
  // - Settling (snap, maximize/restore, fullscreen, or resize commit) -> SMOOTH_CONTRACT_SPRING
  const shouldSpringAnimate =
    !isDragging &&
    (isSettling ||
      Boolean(win.isSnapSettling) ||
      Boolean(win.pendingResizeTransition?.isAnimating));

  const windowTransition = isDragging
    ? {
        x: { duration: 0 },
        y: { duration: 0 },
        width: { duration: 0 },
        height: { duration: 0 },
        borderRadius: { duration: 0 },
      }
    : shouldSpringAnimate
      ? {
          x: SMOOTH_CONTRACT_SPRING,
          y: SMOOTH_CONTRACT_SPRING,
          width: SMOOTH_CONTRACT_SPRING,
          height: SMOOTH_CONTRACT_SPRING,
          borderRadius: { duration: 0.2 },
        }
      : {
          x: { duration: 0 },
          y: { duration: 0 },
          width: { duration: 0 },
          height: { duration: 0 },
          borderRadius: { duration: 0.1 },
        };

  const ANCHOR_MAP = {
    se: 'top left',
    sw: 'top right',
    ne: 'bottom left',
    nw: 'bottom right',
    n: 'bottom center',
    s: 'top center',
    e: 'left center',
    w: 'right center',
  };
  const dynamicTransformOrigin = ANCHOR_MAP[trans?.edgeId] || 'center center';

  const motionStyle = {
    position: isPip || win.fullscreen ? 'fixed' : 'absolute',
    top: 0,
    left: 0,
    zIndex: effectiveZIndex,
    display: win.minimized ? 'none' : undefined,
    transformOrigin: isTransitionAnimating ? dynamicTransformOrigin : 'center center',
  };

  return { isAwaitingFrame, pendingFrom, pendingTo, awaitingBox, targetGeometry, windowTransition, motionStyle };
}
