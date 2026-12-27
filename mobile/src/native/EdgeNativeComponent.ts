import { codegenNativeComponent, type HostComponent, type ViewProps } from 'react-native';

/** Not seen and not touched. Where it lies, a swipe from the border is the app's and not Android's back gesture. */
// Codegen reads the file and knows only an interface that stands in it.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface NativeProps extends ViewProps {}

export default codegenNativeComponent<NativeProps>('OpenDexEdge') as HostComponent<NativeProps>;
