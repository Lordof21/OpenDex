<div align="center">

# OpenDeX

**Your Android phone as a multi-window desktop on Windows.**
Every app in its own resizable window — with its own sound, a taskbar, a file manager and your notifications.

[![License: GPL v3](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
![Status](https://img.shields.io/badge/status-pre--1.0-orange)
![Desktop](https://img.shields.io/badge/desktop-Windows-lightgrey)
![Android](https://img.shields.io/badge/Android-10%2B-green)
[![Latest release](https://img.shields.io/github/v/release/Lordof21/OpenDex?label=release&color=blue)](https://github.com/Lordof21/OpenDex/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/Lordof21/OpenDex?logo=github)](https://github.com/Lordof21/OpenDex/stargazers)

[Demo video](#watch-the-demo) · [Download](#download) · [Install](docs/INSTALL.md) · [Documentation](docs/README.md) · [Türkçe](README.tr.md)

<br>

<a href="https://github.com/Lordof21/OpenDex/stargazers"><img alt="Star OpenDeX on GitHub" src="https://img.shields.io/badge/Star_on_GitHub-24292f?style=for-the-badge&logo=github&logoColor=white"></a>&nbsp;&nbsp;<a href="https://github.com/sponsors/Lordof21"><img alt="Buy me a coffee: sponsor OpenDeX" src="https://img.shields.io/badge/Buy_me_a_coffee-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white"></a>

**Free, open source, and built by one person.**
If OpenDeX gave your phone a second life on your desk, a ⭐ takes two seconds and helps others find it. A ☕ is what keeps the next update coming.

<img alt="OpenDeX: several phone apps in resizable windows on a Windows desktop with a taskbar" src="docs/images/live/hero.webp" width="900">

</div>

## Watch the demo

<div align="center">
<a href="https://www.youtube.com/watch?v=AqUaztzMt1k"><img alt="Watch the OpenDeX demo on YouTube" src="docs/images/live/demo-poster.webp" width="760"></a>

<sub>▶ Watch on YouTube.</sub>
</div>

## Hand an app over, take it back

<!-- TODO: add docs/images/live/handoff.gif (6-10 s: app in a PC window -> "Send to phone" -> phone screen -> back), then uncomment:
<div align="center">
<img alt="An app moves from its PC window to the phone's own screen and back" src="docs/images/live/handoff.gif" width="760">
</div>
-->

Screen mirroring shows the phone's *one* screen in *one* window. OpenDeX gives **each app its own virtual display** and its own window, so apps run side by side — and one click
hands a running app to the phone's screen and back. Nothing is installed on the phone and no root is needed; OpenDeX drives it over `adb`, building on [scrcpy](https://github.com/Genymobile/scrcpy).

## What you get

<table>
<tr>
<td width="50%"><img src="docs/images/live/window-hub.webp" alt="A window with its hub: send to the phone, fill the area, picture-in-picture, key layout, density"><br><b>One hub per window.</b> Send it to the phone, snap, picture-in-picture, key layout, density.</td>
<td width="50%"><img src="docs/images/live/audio.webp" alt="Per-app audio mixer"><br><b>Sound per app.</b> Send each app to the phone, the PC or both, kept in step. <a href="docs/AUDIO.md">How</a></td>
</tr>
<tr>
<td><img src="docs/images/live/files.webp" alt="File manager showing the phone and the PC with a transfer running"><br><b>Files.</b> Phone and PC side by side, resumable transfers, previews.</td>
<td><img src="docs/images/live/media-center.webp" alt="Media center with the playing track and other streams"><br><b>Media Center.</b> Control whatever plays on the phone, pause all streams at once.</td>
</tr>
<tr>
<td><img src="docs/images/live/notifications.webp" alt="Notification center with a calendar"><br><b>Notifications.</b> Grouped by app; one click opens the message in its app.</td>
<td><img src="docs/images/live/phone-load.webp" alt="Phone load panel with temperature and processor charts"><br><b>Phone Load.</b> CPU, temperature and what OpenDeX asks of the phone, in plain words.</td>
</tr>
<tr>
<td><img src="docs/images/live/quick-settings.webp" alt="Quick control center"><br><b>Quick controls.</b> Wi-Fi, Bluetooth, torch, volumes, default sound output.</td>
<td><img src="docs/images/live/settings.webp" alt="OpenDeX settings overview with ready-made profiles"><br><b>Settings.</b> Ready-made profiles for quality, battery or a weak network.</td>
</tr>
</table>

## Download

**Windows (x64)** — from the [Releases page](https://github.com/Lordof21/OpenDex/releases/latest) (checksums in `SHA256SUMS.txt`):

* `OpenDeX_<version>_x64-setup.exe` — installer, asks for its language
* `OpenDeX_<version>_windows-x64_portable.zip` — unzip and run `opendex.exe`

The builds are **unsigned** for now, so Windows may stop the installer once with a blue *Windows protected your PC* window: press *More info*, then *Run anyway*. Check a download against `SHA256SUMS.txt`. See [Code signing policy](#code-signing-policy).

> **Enjoying it?** A [⭐ star](https://github.com/Lordof21/OpenDex/stargazers) helps others find OpenDeX, and a [☕ coffee](https://github.com/sponsors/Lordof21) fuels the next update. Thank you!

## Code signing policy

OpenDeX is applying for free code signing for open source from the [SignPath Foundation](https://signpath.org/). **Until that is granted the Windows builds are unsigned** (SmartScreen warns, and the checksums in `SHA256SUMS.txt` are the way to verify a download). Once it is granted, the installer and the executables in the portable package will be signed with a certificate issued to the SignPath Foundation, and this section will read: *Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).*

How a signed release is made (the workflow is [`.github/workflows/release.yml`](.github/workflows/release.yml)):

* Only a build made by GitHub Actions from a tag of this repository is sent for signing, so what is signed is what the source builds. A build made on a developer's PC is never signed.
* **Roles:** one maintainer, [@Lordof21](https://github.com/Lordof21), is the committer, the reviewer and the approver of a signing request. Signing is approved by hand for every release. Both accounts use multi-factor authentication.
* Only OpenDeX's own files are signed (the app, its backend and the installer). Third-party files are never signed with this certificate.

**Privacy.** OpenDeX talks to your phone over `adb` on your own computer and has no account, no telemetry and no analytics. The one request it makes to the internet by itself is the Updates window asking `api.github.com` for the list of this repository's releases (read-only; nothing about you or your phone is sent; `OPENDEX_UPDATE_CHECK=0` turns it off). "Install adb" downloads Google's platform-tools only when you press it. See also the [security model](docs/SECURITY_MODEL.md).

## Get started

1. On the phone, turn on **USB debugging** (*Settings → About phone*, tap *Build number* seven times, then *Developer options*). Android 11 or newer.
2. Install OpenDeX, plug the phone in, accept the prompt on the phone. No `adb` on the computer? OpenDeX offers to install it with one click.
3. Open OpenDeX and pick an app. No cable? The pairing dialog does QR / code pairing over Wi-Fi.

Details and per-Android-version notes: **[docs/INSTALL.md](docs/INSTALL.md)**. From source: **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**.

> **Pre-1.0.** Verified on one phone (Xiaomi POCO X7 Pro, Android 16) — [what is verified](docs/DEVICE_COMPATIBILITY.md). The interface speaks **20 languages** (machine-translated, not yet reviewed by native speakers — [translating](docs/TRANSLATING.md)); code, API and docs are English.

## More

[Troubleshooting](docs/TROUBLESHOOTING.md) · [FAQ](docs/FAQ.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Security model](docs/SECURITY_MODEL.md) · [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

Local only: no accounts, no cloud, no telemetry. The one thing it asks the internet is whether a newer version exists (GitHub, the version number only; switchable; it never downloads or installs an update). The backend is a local HTTP/WebSocket API — the UI is one client of it ([API](docs/API.md)).

[GPL-3.0-or-later](LICENSE). Builds on [scrcpy](https://github.com/Genymobile/scrcpy) (Apache-2.0) and other open-source components — [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
"Android" is a trademark of Google LLC; OpenDeX is not affiliated with or endorsed by Google, Samsung or Genymobile.
