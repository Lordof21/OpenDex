# Installing and first run

OpenDeX is a **desktop app plus a helper on the phone**. Nothing is installed on the phone — OpenDeX starts its helper
(a small Java process) with `adb`, the same way `scrcpy` starts its server.

> **Status.** OpenDeX is pre-1.0 and has been verified on one phone (see [DEVICE_COMPATIBILITY.md](DEVICE_COMPATIBILITY.md)) and on
> Windows. Expect rough edges on other phones; please report them ([issue forms](../.github/ISSUE_TEMPLATE)).

## What you need

| | |
|---|---|
| **Computer** | Windows 10/11 is the supported desktop. The Tauri packaging also targets macOS (`.dmg`) but that build has not been verified. Linux can run the backend and tests but there is no packaged app. |
| **adb** | Google's *Android platform-tools* (`adb`). OpenDeX does **not** bundle it, but it looks for one at every start (`PATH`, `OPENDEX_ADB_PATH`, the file you picked, the Android SDK) and, when the computer has none, the start-up screen offers **Otomatik kur**: Google's official package is downloaded, checked against the checksum in Google's own manifest and kept in `~/.opendex/platform-tools` — nothing else on the system changes ([CONFIGURATION.md](CONFIGURATION.md)). |
| **Phone** | **Android 11 (API 30) or newer.** Developer options on, **USB debugging** on. For wireless: *Wireless debugging*. Full feature set — per-app audio — needs **Android 13+** (below). |
| **Cable or Wi-Fi** | USB for the lowest latency; Wi-Fi (same network, not a hotspot hosted *by the phone*) works too. |
| **WebView** | Windows: Microsoft Edge WebView2 (present on Windows 11 and current Windows 10). It must be able to decode H.264/HEVC (WebCodecs); OpenDeX tells you at start-up if it cannot. |

### What works on which Android version

| Android | Mirror windows (virtual displays) | Audio | Notes |
|---|---|---|---|
| 11–12 (30–32) | ✔ | one **session** stream (all phone sound, scrcpy's audio capture) | Minimum. Wireless debugging and QR pairing start at 11 too. |
| **13+ (33+)** | ✔ | **per-app audio**: route each app to *Phone* / *DeX* / *Both*, with the cross-device sync | The `AudioPolicy` playback capture used for it needs API 33. |

Smaller differences: from Android 12 (API 31) OpenDeX can restart just an app's *process* in place after a density change; before it, the app is relaunched.

## Install

1. **adb** is optional at this point: if you already have it, nothing to do; if not, OpenDeX offers to install it the first time it starts (step 3).
2. Download the installer from the repository's **Releases** page and run it.
   *(To build it yourself: [BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md); to run it from source: [DEVELOPMENT.md](DEVELOPMENT.md).)*
3. Start **OpenDeX**. Without adb on the computer the start-up screen says so and offers three ways on: **Otomatik kur** (one click, ≈ 8 MB), **Kurulu olanı seç…** (an adb you already have somewhere) or Google's official page; installing one yourself is noticed without a click. Nothing is installed unless you press the button.

## Prepare the phone

1. **Settings → About phone →** tap *Build number* seven times (Developer options appear).
2. **Settings → System → Developer options →** turn on **USB debugging**. On some phones (Xiaomi/HyperOS and a few others) also
   turn on the *"USB debugging (Security settings)"* switch — without it, injected touch is refused.
3. Optional, for cable-free use: turn on **Wireless debugging**. Pair once (*Connect a device › Wireless*); from then on OpenDeX connects
   by itself when that phone appears on the network (*Settings › Power & device* turns this off).

## First run

The boot screen walks through what is actually happening — the local API, the phone, the helper's health check, the services:

![Boot screen](images/boot.webp)

* **Phone plugged in by USB:** accept the *"Allow USB debugging?"* prompt on the phone (tick *Always allow*). OpenDeX finds the
  phone, starts its helper and opens the desktop.
* **No phone yet:** the pairing dialog opens by itself.

  ![Wireless pairing](images/pairing.webp)

  *QR code* — on the phone: Developer options → Wireless debugging → **Pair device with QR code**, and scan. *6-digit code* —
  the same screen, **Pair device with pairing code**. *5555 / USB* — switch a USB-connected phone to Wi-Fi in one click. The
  **computer and the phone must be on the same network**, and the network must be *Private* on Windows; a phone that is itself
  hosting a hotspot to the laptop cannot do wireless debugging.
* **If the helper does not answer** within three health checks, OpenDeX says so ("continuing with ADB") and keeps working through
  `adb`, only slower.

Once the desktop is up, open apps from the launcher (`Ctrl+K`), the desktop icons or the taskbar; each app opens in its own window on
its own virtual display. [README → Features](../README.md#features) shows what is where.

## Where OpenDeX keeps things

| What | Where |
|---|---|
| API token (the one secret between the UI and the local backend) | `~/.opendex/api-token` (mode 0600) |
| Helper key (backend ↔ phone) | `~/.opendex/daemon-token` |
| File manager shell token | `~/.opendex/shell-token` |
| Settings, window layouts, saved devices, file-manager favourites | `~/.opendex/settings.db` (SQLite) |
| Logs | `logs/` next to the backend (rotating, 10 MB × 5; at start, files older than 7 days are deleted and the folder is trimmed to 150 MB) — `OPENDEX_LOG_DIR` moves them |
| On the phone | `/data/local/tmp/opendex-tools.jar`, `/data/local/tmp/opendex-scrcpy-server-….jar` (one per window, gone a moment after it has opened), `/data/local/tmp/opendex-daemon.log` (and a small `opendex-screen-blanked` marker while the panel is switched off by OpenDeX) — nothing else; remove them with `adb shell rm` if you ever want a clean phone |

Everything is local, with two things that reach the internet and only on your say-so: the **new-version check** (below) and the boot screen's one-click
adb install (Google's platform-tools, only when you press it). No telemetry, no accounts. (Your computer
talks to your phone over `adb`; the UI talks to the backend on `127.0.0.1:8710`.)

### New-version check

OpenDeX can tell you when a newer version is out — **it only informs; it never downloads or installs an update**. The first time you start a version that has the check, nothing is asked first: about 30 seconds after start-up and then once a day, the backend asks GitHub's release list (`api.github.com`, over HTTPS) for the newest versions. What is sent: the app name and its version number in the `User-Agent` (plus your IP address, as with any web request) — nothing about you, your phone or how you use OpenDeX. What comes back is shown in the **Updates** app (desktop icon, or *Settings › About*): what is new, a link to the release page. When a check (that reached GitHub) finds a newer version, a dialog says so once per launch and asks whether to remind you again: *Remind me* (asks again the next time you open OpenDeX), *Don't remind* (that version is skipped; a newer one still asks) or *Details* (opens Updates). A dot on the Updates icon stays while a new version is out.

Switch it off in *Updates → Settings*, or for the whole installation with `OPENDEX_UPDATE_CHECK=0` (nothing then leaves the computer; see [CONFIGURATION.md](CONFIGURATION.md#update-check)). With it off, *Check now* still asks, when you press it. Offline, or when GitHub misbehaves, the app says what happened (no internet, GitHub unreachable, a TLS problem, the rate limit…) and keeps showing the last answer it knew. The check is stored in `~/.opendex/update-state.json` (last answer, ETag, skipped version).

## Uninstall

First press **Hand all back to the phone** in *Settings › Phone settings* (it undoes what OpenDeX changed on the phone, below). Then uninstall the app from Windows' *Apps* list, delete `~/.opendex/`, and (optionally) remove the files listed above from the phone.

**Heads-up:** to make freeform windows work, OpenDeX turns on a few Android *developer* multi-window settings on the phone
(`enable_freeform_support`, `force_resizable_activities`, …). They **stay on** after you uninstall. They are harmless to most people but not
nothing; the full list and the `adb` commands that undo them are in
[SECURITY_MODEL.md → What OpenDeX changes on the phone](SECURITY_MODEL.md#what-opendex-changes-on-the-phone). Everything else it changes
while running (the phone staying awake while charging, a panel it switched off, density of a virtual display) is restored when the session ends.

## Problems

[TROUBLESHOOTING.md](TROUBLESHOOTING.md) has the usual causes and the log lines to look for.
