import { codegenNativeComponent, type CodegenTypes, type HostComponent, type ViewProps } from 'react-native';

type PadButton = Readonly<{ id: string }>;
type PadGesture = Readonly<{ name: string }>;
type PadNotice = Readonly<{ code: string }>;
type PadAccess = Readonly<{ on: boolean }>;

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
  sideStrip?: CodegenTypes.WithDefault<'off' | 'right' | 'left', 'off'>;
  threeTap?: CodegenTypes.WithDefault<'middle' | 'none' | 'search', 'middle'>;
  /** JSON list of `{id, x, y, w, h}` in dp: the areas where a still finger is a button. */
  buttons?: string;

  onPadButton?: CodegenTypes.DirectEventHandler<PadButton>;
  onPadGesture?: CodegenTypes.DirectEventHandler<PadGesture>;
  onPadNotice?: CodegenTypes.DirectEventHandler<PadNotice>;
  onPadAccess?: CodegenTypes.DirectEventHandler<PadAccess>;
}

export default codegenNativeComponent<NativeProps>('OpenDexPad') as HostComponent<NativeProps>;
