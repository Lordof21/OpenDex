import { codegenNativeComponent, type CodegenTypes, type HostComponent, type ViewProps } from 'react-native';

type PadButton = Readonly<{ id: string }>;
type PadGesture = Readonly<{ name: string }>;
type PadNotice = Readonly<{ code: string }>;
type PadAccess = Readonly<{ on: boolean }>;
/** Quick adjust, see QuickAdjustMath.java. Lengths in millimetres from the top. */
export type Adjusted = Readonly<{
  /**
   * `start`, `move`, `cancel_in`, `cancel_out`, `refused`, and at the end `end` or `nothing`. From the finger on the
   * list `source_open`, `source`, and then `source_end` or `source_cancel`; `source_tap` when it only touched one.
   */
  phase: string;
  /** `volume`, `video` or `arrows`. */
  kind: string;
  /** Percent, milliseconds of the video or steps. */
  value: CodegenTypes.Double;
  delta: CodegenTypes.Double;
  /** 0 fine, 1 normal, 2 coarse. */
  tier: CodegenTypes.Int32;
  /** -1 or 1 while a finger that rests at this border winds on. */
  edge: CodegenTypes.Int32;
  /** Where the readout is: 0 full, 1 one line, 2 one line on a phone that lies on its side, 3 low. */
  placement: CodegenTypes.Int32;
  /** The middle of the way out, -1 without one. */
  out: CodegenTypes.Double;
  /** The row in the list under that finger. */
  source: CodegenTypes.Int32;
}>;

export interface NativeProps extends ViewProps {
  enabled?: CodegenTypes.WithDefault<boolean, false>;
  pointerSpeed?: CodegenTypes.WithDefault<CodegenTypes.Float, 1>;
  scrollSpeed?: CodegenTypes.WithDefault<CodegenTypes.Float, 1>;
  scrollNatural?: CodegenTypes.WithDefault<boolean, true>;
  haptics?: CodegenTypes.WithDefault<boolean, true>;
  linear?: CodegenTypes.WithDefault<boolean, false>;
  tapDrag?: CodegenTypes.WithDefault<boolean, true>;
  dragLock?: CodegenTypes.WithDefault<boolean, false>;
  gameMode?: CodegenTypes.WithDefault<boolean, false>;
  /** Gestures are recognised and felt, and nothing goes to the PC. */
  practice?: CodegenTypes.WithDefault<boolean, false>;
  /** The phone's keyboard is open, and a swipe from the side closes it. */
  typing?: CodegenTypes.WithDefault<boolean, false>;
  /** A finger that rests tells `lens_start` and, whatever it does then, `lens_end`. */
  lens?: CodegenTypes.WithDefault<boolean, false>;
  sideStrip?: CodegenTypes.WithDefault<'off' | 'right' | 'left', 'off'>;
  threeTap?: CodegenTypes.WithDefault<'middle' | 'none' | 'search', 'middle'>;
  /** JSON list of `{id, x, y, w, h}` in dp: the areas where a still finger is a button. */
  buttons?: string;
  /** JSON of what the fingers adjust, empty while quick adjust is closed. QuickAdjust.java reads it. */
  adjust?: string;

  onPadButton?: CodegenTypes.DirectEventHandler<PadButton>;
  onPadGesture?: CodegenTypes.DirectEventHandler<PadGesture>;
  onPadNotice?: CodegenTypes.DirectEventHandler<PadNotice>;
  onPadAccess?: CodegenTypes.DirectEventHandler<PadAccess>;
  onAdjust?: CodegenTypes.DirectEventHandler<Adjusted>;
}

export default codegenNativeComponent<NativeProps>('OpenDexPad') as HostComponent<NativeProps>;
