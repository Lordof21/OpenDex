import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Codegen turns this into the Java class that OpenDexModule extends.
 * Structured values cross as JSON text: the PC's messages already are, and a second mapping would only drift.
 */
export interface Spec extends TurboModule {
  snapshot(): string;
  send(type: string, json: string): void;
  /** Rejects with one of the names in REASONS. */
  request(type: string, json: string): Promise<string>;
  usePc(id: string): void;
  /** `control` ends what the phone does on the PC, `apps` the phone's windows there, `all` both; `quit` closes the app as well. */
  disconnect(what: string): void;
  wake(): Promise<void>;
  forgetPc(id: string): Promise<void>;
  /** `url`: what the QR code on the PC says. A message `digits` follows, and it resolves once the person there has agreed. */
  pairFromLink(url: string): Promise<void>;
  leavePairing(): void;
  /** `network` or `general`: a page of Android's own settings. */
  openSettings(page: string): void;
  /** Whether the PC may call this app while it is in the background. */
  setWaits(on: boolean): void;
  /** A tag for this app alone, empty for the phone's own. Nothing before Android 13. */
  setLanguage(tag: string): void;
  /** `{immersive, awake, idle, orientation}`; what is missing stays as it is. */
  setMode(json: string): void;
  /** Android asks the user whether the tile may be added to the quick settings. */
  addTile(): void;
  /** The launcher asks the user whether OpenDeX may be put on the home screen. */
  addShortcut(): void;
  /** `tick` or `start`. */
  haptic(kind: string): void;
  copy(text: string): void;
  /** `retry` or `cancel` for one file; `list` brings `onFiles` once more. */
  outbox(action: string, id: string): void;
  /** `{src, level}` of what the volume keys turn, or an empty text: then they are the phone's. */
  setVolumeTarget(json: string): void;

  readonly onLink: CodegenTypes.EventEmitter<string>;
  readonly onMessage: CodegenTypes.EventEmitter<string>;
  /** What was sent to the PC and what waits: a list of `Sent` in state/files.ts. */
  readonly onFiles: CodegenTypes.EventEmitter<string>;
  /** `{src, level}` after a press of a volume key. */
  readonly onVolume: CodegenTypes.EventEmitter<string>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('OpenDex');
