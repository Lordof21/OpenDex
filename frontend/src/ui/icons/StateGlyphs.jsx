// The quick controls' icons MOVE: the signal ripples out, the data arrows fly, the speaker recoils, the torch throws its
// rays, the moon turns in. Each plays when its state changes, and a switched-on one plays again every time the panel
// opens (`play`). Only the drawing moves; the button behind it just changes colour. Strokes use `currentColor`.
import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';

const OUT = [0.22, 1, 0.36, 1];
const BACK = [0.34, 1.56, 0.64, 1];   // overshoots, then settles

/** One run of an animation: a new key replays it. Nothing moves on the very first paint. */
function useRun(state, play) {
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  return { key: `${state}-${state ? play : 0}`, from: mounted.current ? undefined : false };
}

function Glyph({ className = 'size-[22px]', children }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" overflow="visible" aria-hidden="true" className={className}>
      {children}
    </svg>
  );
}

/** The line across a switched-off icon, struck from the top left. */
function Slash({ show, from }) {
  if (!show) return null;
  return <motion.path d="M4 3.8 20 20.2" initial={from} animate={{ pathLength: [0, 1], opacity: [0, 1, 1] }} transition={{ duration: 0.34, ease: OUT, delay: 0.1 }} />;
}

export function WifiGlyph({ on, play = 0, className }) {
  const run = useRun(on, play);
  const arcs = ['M8.6 15.6a4.9 4.9 0 0 1 6.8 0', 'M5.3 12.2a9.5 9.5 0 0 1 13.4 0', 'M2 8.8a14.2 14.2 0 0 1 20 0'];
  return (
    <Glyph className={className}>
      <motion.circle
        key={`dot-${run.key}`} cx="12" cy="19.2" r="1.5" fill="currentColor" stroke="none"
        initial={run.from}
        animate={on ? { scale: [0, 1.9, 1], opacity: 1 } : { scale: 1, opacity: 0.4 }}
        transition={{ duration: 0.45, ease: OUT }}
      />
      {/* The signal ripples outwards from the dot, one arc after the other. */}
      {arcs.map((d, i) => (
        <motion.path
          key={`${i}-${run.key}`}
          d={d}
          style={{ originX: 0.5, originY: 1 }}
          initial={run.from}
          animate={on ? { opacity: [0, 0, 1], scale: [0.4, 1.18, 1], y: [3, -1, 0] } : { opacity: [1, 0.35], scale: [1, 0.86, 1], y: 0 }}
          transition={{ duration: 0.5, ease: OUT, delay: on ? 0.1 + i * 0.13 : 0 }}
        />
      ))}
      <Slash key={`slash-${run.key}`} show={!on} from={run.from} />
    </Glyph>
  );
}

export function BluetoothGlyph({ on, connected = false, play = 0, className }) {
  const run = useRun(on, play);
  return (
    <Glyph className={className}>
      {/* The rune turns over like a card and draws itself. */}
      <motion.path
        key={`rune-${run.key}`}
        d="M7 7.5 17 16.5 12 21V3l5 4.5-10 9"
        style={{ originX: 0.5, originY: 0.5 }}
        initial={run.from}
        animate={on ? { pathLength: [0, 1], scaleX: [-1, 1], scale: [0.7, 1.18, 1], opacity: 1 } : { rotate: [0, -16, 12, -6, 0], opacity: 0.4 }}
        transition={{ duration: on ? 0.62 : 0.45, ease: OUT }}
      />
      {/* A device on the other end: a dot pops out on each side and sends a ping. */}
      {on && connected && [4.2, 19.8].map((cx) => (
        <React.Fragment key={`${cx}-${run.key}`}>
          <motion.circle cx={cx} cy="12" r="1.5" fill="currentColor" stroke="none" initial={run.from} animate={{ scale: [0, 1.8, 1] }} transition={{ duration: 0.45, ease: OUT, delay: 0.4 }} />
          <motion.circle cx={cx} cy="12" r="1.5" strokeWidth="1" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.8, 0], scale: [1, 3.2] }} transition={{ duration: 0.7, ease: OUT, delay: 0.55 }} />
        </React.Fragment>
      ))}
      <Slash key={`slash-${run.key}`} show={!on} from={run.from} />
    </Glyph>
  );
}

export function DataGlyph({ on, play = 0, className }) {
  const run = useRun(on, play);
  // Each arrow leaves in its own direction and comes round from the other side: data flowing.
  const arrow = (d, way) => (
    <motion.path
      key={`${way}-${run.key}`}
      d={d}
      initial={run.from}
      animate={on ? { y: [0, -9 * way, 9 * way, 0], opacity: [1, 0, 0, 1] } : { y: [0, 3 * way, 0], opacity: 0.45 }}
      transition={{ duration: on ? 0.65 : 0.4, ease: OUT, times: on ? [0, 0.35, 0.36, 1] : undefined, delay: way === 1 ? 0 : 0.08 }}
    />
  );
  return (
    <Glyph className={className}>
      {arrow('M8 19V5M4.5 8.5 8 5l3.5 3.5', 1)}
      {arrow('M16 5v14M12.5 15.5 16 19l3.5-3.5', -1)}
      <Slash key={`slash-${run.key}`} show={!on} from={run.from} />
    </Glyph>
  );
}

export function SoundGlyph({ muted, play = 0, className }) {
  const run = useRun(muted, play);
  const wave = (d, delay) => (
    <motion.path
      key={`${d}-${run.key}`}
      d={d}
      style={{ originX: 0, originY: 0.5 }}
      initial={run.from}
      animate={{ opacity: [0, 0, 1], scale: [0.3, 1.25, 1], x: [-4, 1, 0] }}
      transition={{ duration: 0.45, ease: OUT, delay }}
    />
  );
  const cross = (d, delay) => (
    <motion.path key={`${d}-${run.key}`} d={d} initial={run.from} animate={{ pathLength: [0, 1], opacity: [0, 1, 1] }} transition={{ duration: 0.28, ease: OUT, delay }} />
  );
  return (
    <Glyph className={className}>
      <motion.path
        key={`body-${run.key}`}
        d="M3.5 9.3h3.3L11.6 5.3v13.4L6.8 14.7H3.5z"
        style={{ originX: 1, originY: 0.5 }}
        initial={run.from}
        animate={muted ? { x: [0, -3, 1.5, 0], rotate: [0, -10, 6, 0] } : { scale: [0.85, 1.14, 1] }}
        transition={{ duration: 0.45, ease: OUT }}
      />
      {muted
        ? <>{cross('m15.4 9.4 5.2 5.2', 0.12)}{cross('m20.6 9.4-5.2 5.2', 0.24)}</>
        : <>{wave('M15 9.2a4 4 0 0 1 0 5.6', 0.08)}{wave('M17.8 6.6a8 8 0 0 1 0 10.8', 0.22)}</>}
    </Glyph>
  );
}

export function TorchGlyph({ on, play = 0, className }) {
  const run = useRun(on, play);
  return (
    <Glyph className={className}>
      <motion.g key={`body-${run.key}`} initial={run.from} animate={on ? { y: [3, -2, 0], rotate: [-12, 8, 0] } : { y: [0, 2, 0] }} transition={{ duration: 0.45, ease: BACK }}>
        <motion.path d="M8.5 8.2h7v2.3l-1.8 2.7V21h-3.4v-7.8l-1.8-2.7z" fill="currentColor" initial={run.from} animate={{ fillOpacity: on ? [0, 0.6, 0.3] : 0 }} transition={{ duration: 0.5, delay: 0.1 }} />
        <path d="M12 14.6v1.6" />
      </motion.g>
      {on && ['M12 5.2V2', 'M8 5.8 5.8 3.4', 'm16 5.8 2.2-2.4'].map((d, i) => (
        <motion.path
          key={`${d}-${run.key}`}
          d={d}
          style={{ originX: 0.5, originY: 1 }}
          initial={run.from}
          animate={{ opacity: [0, 0, 1], scale: [0.2, 1.5, 1] }}
          transition={{ duration: 0.45, ease: OUT, delay: 0.18 + i * 0.07 }}
        />
      ))}
    </Glyph>
  );
}

/** `off`: the phone's screen is switched off — a moon turns in; otherwise the glass shines. */
export function ScreenGlyph({ off, play = 0, className }) {
  const run = useRun(off, play);
  return (
    <Glyph className={className}>
      <motion.g key={`body-${run.key}`} style={{ originX: 0.5, originY: 0.5 }} initial={run.from} animate={{ scale: [0.86, 1.08, 1] }} transition={{ duration: 0.4, ease: OUT }}>
        <rect x="6.5" y="2.8" width="11" height="18.4" rx="2.8" />
        <path d="M10.8 18.2h2.4" />
      </motion.g>
      {off ? (
        <motion.path
          key={`moon-${run.key}`}
          d="M13.6 7.6a3.3 3.3 0 1 0 1.4 5.6 3 3 0 0 1-1.4-5.6z"
          fill="currentColor"
          stroke="none"
          style={{ originX: 0.5, originY: 0.5 }}
          initial={run.from}
          animate={{ scale: [0, 1.4, 1], rotate: [-160, 12, 0] }}
          transition={{ duration: 0.6, ease: OUT, delay: 0.08 }}
        />
      ) : (
        ['M9.4 9.4 12.4 6.4', 'M9.4 13 14.6 7.8'].map((d, i) => (
          <motion.path key={`${d}-${run.key}`} d={d} initial={run.from} animate={{ pathLength: [0, 1], opacity: [0, 1, 1] }} transition={{ duration: 0.3, ease: OUT, delay: 0.14 + i * 0.1 }} />
        ))
      )}
    </Glyph>
  );
}

/** The mixer's knobs slide to other levels and back when the panel opens. */
export function MixerGlyph({ play = 0, className }) {
  const run = useRun(true, play);
  const rows = [[6, [15, 8, 15]], [12, [9, 16, 9]], [18, [13, 7, 13]]];
  return (
    <Glyph className={className}>
      {rows.map(([y, path], i) => (
        <React.Fragment key={y}>
          <path d={`M4 ${y}h16`} />
          <motion.circle key={`${y}-${run.key}`} cy={y} r="2.3" fill="currentColor" stroke="none" cx={path[0]} initial={run.from} animate={{ cx: path }} transition={{ duration: 0.75, ease: OUT, delay: i * 0.08 }} />
        </React.Fragment>
      ))}
    </Glyph>
  );
}
