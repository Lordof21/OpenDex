import { readdirSync } from 'fs';
import { join } from 'path';
import type { ExpoConfig } from 'expo/config';
import { withGradleProperties } from 'expo/config-plugins';
import { version } from './package.json';

const dev = process.env.OPENDEX_VARIANT === 'dev';

/** Read by the generated root project; modules/opendex/android/build.gradle takes its numbers from there. */
const gradle: Record<string, string> = {
  'android.minSdkVersion': '29',
  // 37 would make Android 17 ask for the local network permission on first launch.
  'android.targetSdkVersion': '36',
  'android.compileSdkVersion': '37',
  // The emulator needs x86_64; every phone OpenDeX supports is arm64.
  reactNativeArchitectures: dev ? 'arm64-v8a,x86_64' : 'arm64-v8a',
  // iroh's jar also brings its library for desktop computers, 65 MB that a phone cannot use.
  'android.packagingOptions.excludes': '/win32-*/**,/linux-*/**,/darwin-*/**,/com/sun/jna/**',
};

/** Built into the app: nothing is loaded at the start, and no text changes its shape. */
const face = (name: string, file: string, weight: number) => ({
  path: `./node_modules/@expo-google-fonts/${name}/${file}.ttf`, weight,
});
const fonts = [
  {
    fontFamily: 'Manrope',
    fontDefinitions: [
      face('manrope', '400Regular/Manrope_400Regular', 400), face('manrope', '600SemiBold/Manrope_600SemiBold', 600)],
  },
  { fontFamily: 'IBM Plex Mono', fontDefinitions: [face('ibm-plex-mono', '500Medium/IBMPlexMono_500Medium', 500)] },
];

/** Android offers these in its own setting for the app's language. */
const languages = readdirSync(join(__dirname, 'src/locales')).map((file) => file.replace('.json', ''));

const config: ExpoConfig = {
  name: dev ? 'OpenDeX Dev' : 'OpenDeX',
  slug: 'opendex-phone',
  version,
  scheme: 'opendex',
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  platforms: ['android'],
  plugins: [
    ['expo-font', { android: { fonts } }],
    ['expo-localization', { supportedLocales: { android: languages } }],
  ],
  android: {
    package: dev ? 'com.opendex.phone.dev' : 'com.opendex.phone',
    // Raised by hand, only when mobile/ or docs/PHONE_APP_PROTOCOL.md changed.
    versionCode: 1,
    // Pairing keys must not leave the phone in a backup.
    allowBackup: false,
    // The template asks for these; the app never touches shared storage.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      // The development client draws its menu over other apps; a release has nothing to draw.
      ...(dev ? [] : ['android.permission.SYSTEM_ALERT_WINDOW']),
    ],
  },
};

export default withGradleProperties(config, (native) => {
  const kept = native.modResults.filter((line) => line.type !== 'property' || !(line.key in gradle));
  const own = Object.entries(gradle).map(([key, value]) => ({ type: 'property' as const, key, value }));
  native.modResults = [...kept, ...own];
  return native;
});
