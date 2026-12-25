import { codegenNativeComponent, type CodegenTypes, type HostComponent, type ViewProps } from 'react-native';

type Preview = Readonly<{ text: string }>;

/** The field is not seen. What is typed into it goes to the PC without passing through JavaScript. */
export interface NativeProps extends ViewProps {
  /** Brings the phone's keyboard, or sends it away. */
  active?: CodegenTypes.WithDefault<boolean, false>;
  /** The keyboard neither suggests nor learns, and the preview shows dots. */
  password?: CodegenTypes.WithDefault<boolean, false>;
  /** Names of modifiers with commas between them. `onShortcut` tells when the ones for a single key are used up. */
  onceMods?: string;
  lockedMods?: string;
  /** Another number means that the PC's text cursor went elsewhere: corrections must not reach back over that. */
  moved?: CodegenTypes.WithDefault<CodegenTypes.Int32, 0>;

  /** The end of what was typed. For the eyes only: it is stored nowhere. */
  onPreview?: CodegenTypes.DirectEventHandler<Preview>;
  onShortcut?: CodegenTypes.DirectEventHandler<null>;
}

export default codegenNativeComponent<NativeProps>('OpenDexKeyInput') as HostComponent<NativeProps>;
