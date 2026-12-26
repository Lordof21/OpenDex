import LineAfter from 'lucide-react-native/icons/arrow-right-to-line';
import LineBefore from 'lucide-react-native/icons/arrow-left-to-line';
import ArrowBack from 'lucide-react-native/icons/arrow-left';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import House from 'lucide-react-native/icons/house';
import Pointer from 'lucide-react-native/icons/mouse-pointer-2';
import Plus from 'lucide-react-native/icons/plus';
import Hand from 'lucide-react-native/icons/pointer';
import Turned from 'lucide-react-native/icons/rotate-cw-square';
import Smartphone from 'lucide-react-native/icons/smartphone';
import Squares from 'lucide-react-native/icons/square-stack';
import Cross from 'lucide-react-native/icons/x';
import { useCallback, useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  Easing, makeMutable, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { Icon } from './Button';

/**
 * The icons of the buttons on the pad and on a live picture. It is their own lines that move when they are pressed: a knob slides,
 * a key goes down. Drawn as lucide draws them, on 24 by 24. `beat` runs from 0 to 1 once for a touch, and at both ends the
 * icon is at rest.
 */
type Look = { size?: number; color?: string; beat?: SharedValue<number> };
export type MovingIcon = ComponentType<Look>;

const BEAT_MS = 520;
const still = makeMutable(0);

/** One beat, and how to play it. */
export function useBeat() {
  const beat = useSharedValue(0);
  const play = useCallback(() => {
    beat.value = 0;
    beat.value = withTiming(1, { duration: BEAT_MS, easing: Easing.out(Easing.quad) });
  }, [beat]);
  return { beat, play };
}

/** Plays whenever `count` goes up, and not when it is first drawn. */
export function useBeatOn(count: number) {
  const { beat, play } = useBeat();
  const last = useRef(count);
  useEffect(() => {
    if (count > last.current) play();
    last.current = count;
  }, [count, play]);
  return beat;
}

/** There and back. `late`: the part of the beat that passes first. */
function swell(beat: number, late = 0): number {
  'worklet';
  const own = Math.min(1, Math.max(0, (beat - late) / (1 - late)));
  return Math.sin(own * Math.PI);
}

/** To one side, to the other, and to rest. */
function sway(beat: number): number {
  'worklet';
  return Math.sin(beat * Math.PI * 3) * (1 - beat);
}

type Transform = NonNullable<ViewStyle['transform']>;
type Move = (beat: number, scale: number) => Transform;

const none: Move = () => {
  'worklet';
  return [];
};

type Drawn = { scale: number; color: string | undefined; beat: SharedValue<number> };
type StrokeProps = Drawn & {
  /** From here to there, on 24 by 24; it lies or stands. */
  from: readonly [number, number]; to: readonly [number, number];
  /** Runs on the UI thread. What moves is laid out and drawn once: a line that was drawn anew in each frame took more than a frame. */
  move: Move;
  /** What stays where it is while it becomes shorter. */
  origin?: string;
};

/** A straight line with round ends, as lucide's are. */
function Stroke({ from: [x, y], to: [right, low], scale, color, beat, move, origin }: StrokeProps) {
  const style = useAnimatedStyle(() => ({ transform: move(beat.value, scale) as [] }));
  return (
    <Animated.View style={[{
      position: 'absolute', left: (x - 1) * scale, top: (y - 1) * scale, width: (right - x + 2) * scale, height: (low - y + 2) * scale,
      borderRadius: scale, backgroundColor: color, transformOrigin: origin,
    }, style]} />
  );
}

/** Everything else of an icon, in one piece. */
function Piece({ scale, color, beat, move = none, children }: Drawn & { move?: Move; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({ transform: move(beat.value, scale) as [] }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Svg width={24 * scale} height={24 * scale} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {children}
      </Svg>
    </Animated.View>
  );
}

const drawn = (draw: (all: Drawn) => ReactNode): MovingIcon => function Icon({ size = 24, color, beat = still }) {
  return <View style={{ width: size, height: size }}>{draw({ scale: size / 24, color, beat })}</View>;
};

/** A row of the sliders: its knob goes there and back, and the lines beside it give way. */
function Row({ y, left, knob, right, by, late, ...all }: Drawn & { y: number; left: number; knob: number; right: number; by: number; late: number }) {
  return (
    <>
      <Stroke {...all} from={[3, y]} to={[left, y]} origin="left" move={(beat) => {
        'worklet';
        return [{ scaleX: 1 + (by / (left - 1)) * swell(beat, late) }];
      }} />
      <Stroke {...all} from={[right, y]} to={[21, y]} origin="right" move={(beat) => {
        'worklet';
        return [{ scaleX: 1 - (by / (23 - right)) * swell(beat, late) }];
      }} />
      <Stroke {...all} from={[knob, y - 2]} to={[knob, y + 2]} move={(beat, scale) => {
        'worklet';
        return [{ translateX: by * scale * swell(beat, late) }];
      }} />
    </>
  );
}

/** Three knobs, each on its own way. */
export const Sliders = drawn((all) => (
  <>
    <Row {...all} y={5} left={10} knob={14} right={14} by={-5} late={0} />
    <Row {...all} y={12} left={8} knob={8} right={12} by={6} late={0.1} />
    <Row {...all} y={19} left={12} knob={16} right={16} by={-6} late={0.2} />
  </>
));

const FRAME = <Rect width={20} height={16} x={2} y={4} rx={2} />;

/** Somebody types a word and a space. */
export const Keyboard = drawn((all) => (
  <>
    <Piece {...all}>{FRAME}</Piece>
    {[6, 10, 14, 18].map((x, index) => (
      <Stroke key={x} {...all} from={[x, 8]} to={[x, 8]} move={(beat, scale) => {
        'worklet';
        return [{ translateY: 1.6 * scale * swell(beat, index * 0.12) }];
      }} />
    ))}
    <Piece {...all} move={(beat, scale) => {
      'worklet';
      return [{ translateY: 1.2 * scale * swell(beat, 0.25) }];
    }}><Path d="M8 12h.01M12 12h.01M16 12h.01" /></Piece>
    <Stroke {...all} from={[7, 16]} to={[17, 16]} move={(beat) => {
      'worklet';
      return [{ scaleX: 1 - 0.45 * swell(beat, 0.35) }];
    }} />
  </>
));

/** The button below the pad is pressed. */
export const Touchpad = drawn((all) => (
  <>
    <Piece {...all}>{FRAME}</Piece>
    <Stroke {...all} from={[2.6, 14]} to={[21.4, 14]} move={(beat, scale) => {
      'worklet';
      return [{ translateY: -3 * scale * swell(beat) }];
    }} />
    <Stroke {...all} from={[12, 14]} to={[12, 20]} origin="bottom" move={(beat) => {
      'worklet';
      return [{ scaleY: 1 + 0.375 * swell(beat) }];
    }} />
  </>
));

/** What is here goes there, and the other way round. */
export const Exchange = drawn((all) => (
  <>
    <Piece {...all} move={(beat, scale) => {
      'worklet';
      return [{ translateX: 3 * scale * swell(beat) }];
    }}><Path d="m16 3 4 4-4 4M20 7H4" /></Piece>
    <Piece {...all} move={(beat, scale) => {
      'worklet';
      return [{ translateX: -3 * scale * swell(beat) }];
    }}><Path d="m8 21-4-4 4-4M4 17h16" /></Piece>
  </>
));

export const Monitor = drawn((all) => (
  <>
    <Piece {...all} move={(beat, scale) => {
      'worklet';
      return [{ translateY: -1.8 * scale * swell(beat) }];
    }}><Rect width={20} height={14} x={2} y={3} rx={2} /></Piece>
    <Stroke {...all} from={[12, 17]} to={[12, 21]} origin="bottom" move={(beat) => {
      'worklet';
      return [{ scaleY: 1 + 0.3 * swell(beat) }];
    }} />
    <Stroke {...all} from={[8, 21]} to={[16, 21]} move={none} />
  </>
));

export const Enlarge = drawn((all) => (
  <>
    <Piece {...all}><Circle cx={11} cy={11} r={8} /><Path d="M21 21l-4.35-4.35" /></Piece>
    <Stroke {...all} from={[11, 8]} to={[11, 14]} move={(beat) => {
      'worklet';
      return [{ scaleY: 1 + 0.5 * swell(beat) }];
    }} />
    <Stroke {...all} from={[8, 11]} to={[14, 11]} move={(beat) => {
      'worklet';
      return [{ scaleX: 1 + 0.5 * swell(beat) }];
    }} />
  </>
));

/** A wave runs through the three points. */
export const More = drawn((all) => [5, 12, 19].map((x, index) => (
  <Piece key={x} {...all} move={(beat, scale) => {
    'worklet';
    return [{ translateY: -4 * scale * swell(beat, index * 0.18) }];
  }}><Circle cx={x} cy={12} r={1} /></Piece>
)));

/** One turns into the other. */
export function PlayPause({ size = 24, color, playing }: { size?: number; color?: string; playing: boolean }) {
  const at = useSharedValue(playing ? 0 : 1);
  useEffect(() => {
    at.value = withSpring(playing ? 0 : 1, { duration: 320, dampingRatio: 0.9 });
  }, [playing, at]);
  const pause = useAnimatedStyle(() => ({ opacity: 1 - at.value, transform: [{ rotate: `${90 * at.value}deg` }, { scale: 1 - 0.4 * at.value }] }));
  const play = useAnimatedStyle(() => ({ opacity: at.value, transform: [{ rotate: `${90 * (at.value - 1)}deg` }, { scale: 0.6 + 0.4 * at.value }] }));
  const sheet = { width: size, height: size, viewBox: '0 0 24 24', fill: color, stroke: color, strokeWidth: 1.5, strokeLinejoin: 'round' } as const;
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[StyleSheet.absoluteFill, pause]}>
        <Svg {...sheet}><Rect x={5} y={4} width={4} height={16} rx={1} /><Rect x={15} y={4} width={4} height={16} rx={1} /></Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, play]}><Svg {...sheet}><Path d="M7 4.5 19 12 7 19.5Z" /></Svg></Animated.View>
    </View>
  );
}

// --- one piece, which moves as a whole ---

const whole = (Sign: Icon, move: (beat: number) => Transform): MovingIcon => function Whole({ size = 24, color, beat = still }) {
  const style = useAnimatedStyle(() => ({ transform: move(beat.value) as [] }));
  return <Animated.View style={style}><Sign size={size} color={color} /></Animated.View>;
};
const aside = (Sign: Icon, way: number) => whole(Sign, (beat) => {
  'worklet';
  return [{ translateX: way * 5 * swell(beat) }];
});
/** The sign looks the same after a quarter. */
const quarter = (Sign: Icon) => whole(Sign, (beat) => {
  'worklet';
  return [{ rotate: `${90 * beat}deg` }];
});

export const Turning = whole(Turned, (beat) => {
  'worklet';
  return [{ rotate: `${360 * beat}deg` }];
});
export const Mouse = whole(Pointer, (beat) => {
  'worklet';
  return [{ translateX: -4 * swell(beat) }, { translateY: -4 * swell(beat) }];
});
export const Finger = whole(Hand, (beat) => {
  'worklet';
  return [{ translateY: 3 * swell(beat) }, { scale: 1 - 0.14 * swell(beat) }];
});
export const Phone = whole(Smartphone, (beat) => {
  'worklet';
  return [{ rotate: `${16 * sway(beat)}deg` }];
});
export const Home = whole(House, (beat) => {
  'worklet';
  return [{ translateY: -4 * swell(beat) }];
});
export const Recents = whole(Squares, (beat) => {
  'worklet';
  return [{ translateX: 2 * swell(beat) }, { translateY: 2 * swell(beat) }, { scale: 1 + 0.1 * swell(beat) }];
});
export const New = quarter(Plus);
export const Close = quarter(Cross);
export const Back = aside(ArrowBack, -1);
export const Previous = aside(ChevronLeft, -1);
export const Next = aside(ChevronRight, 1);
export const TabBefore = aside(LineBefore, -1);
export const TabAfter = aside(LineAfter, 1);
