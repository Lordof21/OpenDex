# FAQ

**Is this scrcpy?** It *uses* scrcpy's phone-side server (v4.1, Apache-2.0) with four small patches, but the product is different: scrcpy mirrors the phone's
**one** screen into one window. OpenDeX opens **each app on its own virtual display** and shows it in **its own window**, so you can run several apps side by side,
resize them, snap them, hand them back to the phone, and use a taskbar, launcher, file manager, per-app audio and notification centre around them.
([ARCHITECTURE.md](ARCHITECTURE.md))

**Does it need root? Does it install anything on the phone?** No root, and no app is needed. It pushes two jars to `/data/local/tmp` and starts them with `adb` as the `shell` user.
It does change a few Android developer multi-window settings that stay on — [SECURITY_MODEL.md](SECURITY_MODEL.md#what-opendex-changes-on-the-phone).

**What is the phone app for, then?** It is optional and comes with OpenDeX (*Settings › Phone app*). With it the phone is this computer's touchpad, keyboard, volume control and second look at its screen,
and the windows come over an end-to-end encrypted line that needs neither the open port 5555 nor a cable. Without it everything else works as before.

**Which phones and Android versions?** Android 11+ for windows, 13+ for per-app audio. Verified on one phone only — [DEVICE_COMPATIBILITY.md](DEVICE_COMPATIBILITY.md).

**Windows only?** The packaged app targets Windows. The backend and the UI are cross-platform code (Linux CI), but there is no Linux/macOS package, and the Java helper build script
looks for the Android SDK in Windows locations — [ROADMAP.md](ROADMAP.md).

**Which languages does the interface speak?** Twenty: Turkish (the source language, because the project began in Turkish), English and 18 more — chosen in the taskbar → *Hidden icons* → **Language** (the app reloads). Every language except Turkish is machine-translated and has not been reviewed by native speakers, and some error sentences from the backend are still Turkish. To fix or add a language: [TRANSLATING.md](TRANSLATING.md). The code, the API and these docs are English.

**Is it safe? Does it phone home?** It has no accounts or telemetry. The only connection it makes on its own is the new-version check: it asks GitHub's release list for the version number (nothing else is sent), shows you what is new and never downloads or installs anything. It is on by default and can be switched off in *Updates*, or for good with `OPENDEX_UPDATE_CHECK=0`. (The boot screen's one-click adb install downloads Google's platform-tools, only when you press it.) The local API is protected by an Origin/Host guard and a bearer
token — [SECURITY_MODEL.md](SECURITY_MODEL.md). Anyone with `adb` access to your phone controls it, with or without OpenDeX.

**Can I use my banking app?** Apps that mark their window *secure* (most banking and DRM apps) draw black in any screen mirror, OpenDeX included — that is Android, not a bug.
Treat a mirror of your phone like your phone: it shows everything the phone shows.

**What are the REST API, the OpenAPI file and the WebSockets for?** The desktop UI is just one client of a local API. [API.md](API.md) explains it: the REST API for commands and
reads, the WebSockets for live video / audio / touch / events, and `docs/api/openapi.json` — the machine-readable description you can feed to a client generator or Postman to script OpenDeX
from another language.

**Can I script it / make my own UI?** Yes — that is what the API is for. Read the token from `~/.opendex/api-token` and start with the quick start in [API.md](API.md#quick-start).

**Why is text typed slightly differently from a real keyboard?** Characters with a key code are injected as keys; the few without one (`ç ğ ı ö ş ü …`) go through the clipboard-and-paste path of scrcpy, because there is no keyboard app on the phone.

**Are the release builds obfuscated?** No. The code is open, so the interface is only minified and the phone helper is a plain dex. Both can be obfuscated on purpose — [BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md#hardening-of-release-builds-obfuscation--and-why-you-may-not-want-it).

**Multiple phones?** One bound phone at a time; the device centre lets you switch between known phones and between USB and Wi-Fi.

**License?** GPL-3.0-or-later ([LICENSE](../LICENSE)). Third-party components and their licences: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
