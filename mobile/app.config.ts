import { readdirSync } from 'fs';
import { join } from 'path';
import type { ExpoConfig } from 'expo/config';
import { AndroidConfig, withAndroidManifest, withAndroidStyles, withGradleProperties, withMainActivity } from 'expo/config-plugins';
import { version } from './package.json';

const dev = process.env.OPENDEX_VARIANT === 'dev';

/** Read by the generated root project; modules/opendex/android/build.gradle takes its numbers from there. */
const gradle: Record<string, string> = {
  'android.minSdkVersion': '29',
  // 37 would make Android 17 ask for the local network permission on first launch.
  'android.targetSdkVersion': '36',
  'android.compileSdkVersion': '37',
  // Every phone OpenDeX supports is arm64. An emulator on a PC needs x86_64: OPENDEX_ABIS=arm64-v8a,x86_64.
  reactNativeArchitectures: process.env.OPENDEX_ABIS ?? 'arm64-v8a',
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
  icon: './assets/icon.png',          // drawn by scripts/make_mobile_icon.py
  plugins: [
    ['expo-font', { android: { fonts } }],
    // Only the QR code on the PC's screen is read: no sound and no recording.
    ['expo-camera', { microphonePermission: false, recordAudioAndroid: false, barcodeScannerEnabled: true }],
    ['expo-localization', { supportedLocales: { android: languages } }],
  ],
  android: {
    package: dev ? 'com.opendex.phone.dev' : 'com.opendex.phone',
    adaptiveIcon: {
      foregroundImage: './assets/icon-front.png', monochromeImage: './assets/icon-front.png', backgroundColor: '#211d19',
    },
    // Raised by hand, only when mobile/ or docs/PHONE_APP_PROTOCOL.md changed.
    versionCode: 1,
    // Pairing keys must not leave the phone in a backup.
    allowBackup: false,
    // The template asks for these; the app never touches shared storage.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.RECORD_AUDIO',
      // The development client draws its menu over other apps; a release has nothing to draw.
      ...(dev ? [] : ['android.permission.SYSTEM_ALERT_WINDOW']),
    ],
  },
};

/**
 * The template stretches a placeholder picture over the whole window while the app starts. A plain ground instead: Android 12
 * and later put the app's own icon in its middle, and the first screen comes in on the same colour.
 */
const withPlainStart = (own: ExpoConfig) => withAndroidStyles(own, (native) => {
  for (const name of ['AppTheme', 'Theme.App.SplashScreen']) {
    native.modResults = AndroidConfig.Styles.assignStylesValue(native.modResults, {
      add: true, parent: { name, parent: name === 'AppTheme' ? 'Theme.AppCompat.DayNight.NoActionBar' : 'AppTheme' },
      name: 'android:windowBackground', value: '@color/opendex_ground',
    });
  }
  return native;
});

/** The development client's floating button would cover the screens; shaking the phone still opens its menu. */
const withoutFloatingButton = (own: ExpoConfig) => !dev ? own : withAndroidManifest(own, (native) => {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(native.modResults);
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'EXDevMenuShowFloatingActionButton', 'false');
  return native;
});

/**
 * OpenDeX moves the app between the phone's display and its own, and changes the density of those. All that differs between them is
 * named here, so Android does not start the activity anew; DisplayFit.java then has React Native measure again.
 */
const DISPLAY_CHANGES = ['density', 'colorMode', 'touchscreen', 'navigation', 'fontScale'];

const withAnyDisplay = (own: ExpoConfig) => withMainActivity(withAndroidManifest(own, (native) => {
  const { $: activity } = AndroidConfig.Manifest.getMainActivityOrThrow(native.modResults);
  const known = (activity['android:configChanges'] ?? '').split('|').filter(Boolean);
  activity['android:configChanges'] = [...new Set([...known, ...DISPLAY_CHANGES])].join('|');
  return native;
}), (native) => {
  const put = (before: string, own: string) => {
    if (!native.modResults.contents.includes(before)) throw new Error(`MainActivity has changed: ${before}`);
    native.modResults.contents = native.modResults.contents.replace(before, own);
  };
  if (native.modResults.contents.includes('DisplayFit')) return native;
  put('    super.onCreate(null)\n', '    DisplayFit.begin(this)\n    super.onCreate(null)\n    DisplayFit.follow(this)\n');
  put('class MainActivity : ReactActivity() {\n', `class MainActivity : ReactActivity() {
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    DisplayFit.changed(this)
  }

`);
  put('import android.os.Bundle\n', 'import android.content.res.Configuration\nimport android.os.Bundle\nimport com.opendex.phone.system.DisplayFit\n');
  return native;
});

export default withGradleProperties(withAnyDisplay(withoutFloatingButton(withPlainStart(config))), (native) => {
  const kept = native.modResults.filter((line) => line.type !== 'property' || !(line.key in gradle));
  const own = Object.entries(gradle).map(([key, value]) => ({ type: 'property' as const, key, value }));
  native.modResults = [...kept, ...own];
  return native;
});
