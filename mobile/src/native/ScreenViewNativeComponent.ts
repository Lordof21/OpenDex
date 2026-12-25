import { codegenNativeComponent, type CodegenTypes, type HostComponent, type ViewProps } from 'react-native';

type PadGesture = Readonly<{ name: string }>;
type PadNotice = Readonly<{ code: string }>;
type ViewFailed = Readonly<{ code: string }>;
// The generator reads one file at a time, so what PadViewNativeComponent.ts describes stands here once more.
type Adjusted = Readonly<{
  phase: string;
  kind: string;
  value: CodegenTypes.Double;
  delta: CodegenTypes.Double;
  tier: CodegenTypes.Int32;
  edge: CodegenTypes.Int32;
  placement: CodegenTypes.Int32;
  out: CodegenTypes.Double;
  source: CodegenTypes.Int32;
}>;

export interface NativeProps extends ViewProps {
  /** The number that the PC has given its picture. 0: none, and the last frame stays. */
  view?: CodegenTypes.WithDefault<CodegenTypes.Int32, 0>;
  /** As a mouse all of the view is a pad; as a touch screen the picture is one. */
  input?: CodegenTypes.WithDefault<'mouse' | 'touch', 'mouse'>;
  /** Another number: a press on the button that enlarges the picture on this phone, or shows all of it again. */
  glass?: CodegenTypes.WithDefault<CodegenTypes.Int32, 0>;
  /** A lens: a piece of the picture, large, with the pointer in the middle. */
  follow?: CodegenTypes.WithDefault<boolean, false>;

  // As the pad's.
  enabled?: CodegenTypes.WithDefault<boolean, false>;
  pointerSpeed?: CodegenTypes.WithDefault<CodegenTypes.Float, 1>;
  scrollSpeed?: CodegenTypes.WithDefault<CodegenTypes.Float, 1>;
  scrollNatural?: CodegenTypes.WithDefault<boolean, true>;
  haptics?: CodegenTypes.WithDefault<boolean, true>;
  linear?: CodegenTypes.WithDefault<boolean, false>;
  tapDrag?: CodegenTypes.WithDefault<boolean, true>;
  dragLock?: CodegenTypes.WithDefault<boolean, false>;
  gameMode?: CodegenTypes.WithDefault<boolean, false>;
  sideStrip?: CodegenTypes.WithDefault<'off' | 'right' | 'left', 'off'>;
  threeTap?: CodegenTypes.WithDefault<'middle' | 'none' | 'search', 'middle'>;
  adjust?: string;

  /** The picture shows, for the first time or in a new shape. */
  onFirstFrame?: CodegenTypes.DirectEventHandler<null>;
  /** It has ended by itself: `lost`, `no_decoder` or another name of protocol.ts. */
  onViewError?: CodegenTypes.DirectEventHandler<ViewFailed>;
  onPadGesture?: CodegenTypes.DirectEventHandler<PadGesture>;
  onPadNotice?: CodegenTypes.DirectEventHandler<PadNotice>;
  onAdjust?: CodegenTypes.DirectEventHandler<Adjusted>;
}

export default codegenNativeComponent<NativeProps>('OpenDexScreen') as HostComponent<NativeProps>;
