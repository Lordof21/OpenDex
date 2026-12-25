// The phone-mirror pseudo-app has used two package identifiers historically. Every place that needs "is this window the phone screen, not a
// real app" had re-implemented the same check independently and drifted
// between exact-match and startsWith — one shared check instead.
const MIRROR_PACKAGE_PREFIXES = ['com.opendex.screen_mirror', 'com.android.internal.mirror'];

export function isMirrorPackage(pkg) {
  return MIRROR_PACKAGE_PREFIXES.some((prefix) => pkg?.startsWith(prefix));
}

// OpenDeX's app on the phone, the released one and the development edition: a real app, with its own icon and task.
const PHONE_APP_PACKAGES = ['com.opendex.phone', 'com.opendex.phone.dev'];

/** One of OpenDeX's own tools on the desktop (Settings, Files, the mirror...): nothing on the phone stands behind it. */
export function isOwnTool(pkg) {
  return Boolean(pkg?.startsWith('com.opendex.')) && !PHONE_APP_PACKAGES.includes(pkg);
}
