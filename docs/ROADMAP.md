# Roadmap

Intentions, not promises. Items marked ⚠ are known gaps that the documentation otherwise tells you about.

## Next

* **Native review of the UI translations** (⚠ the 18 non-English, non-Turkish languages are machine-translated — [TRANSLATING.md](TRANSLATING.md)): start with `ku`, `hi`, `th` and `vi`. The backend's error sentences are still Turkish and are not part of the locale files yet.
* **Restore what OpenDeX changes on the phone** (⚠ the developer multi-window settings stay on after uninstall — [SECURITY_MODEL.md](SECURITY_MODEL.md#what-opendex-changes-on-the-phone)): remember the original values and restore them on unbind, or at least a "reset phone settings" action.
* **A first published release** with an automated, reproducible pipeline and a signed installer.
* **CI on Windows and for releases**: the backend (lint, tests, JVM tests, documentation drift) and frontend (tests, build) workflows exist and run on Linux; a Windows build job and a release workflow do not.
* **Typed API responses** (⚠ the OpenAPI document describes the answer of only 19 of ~123 operations — [API.md](API.md#responses-without-a-declared-schema)): give the rest `response_model`s so generated clients are typed.

## Platform and contributor experience

* **Cross-platform build of the phone helper** (⚠ `backend/java/build.py` looks for the Android SDK in Windows locations).
* **macOS and Linux packages** (the Tauri config lists a `.dmg`, never built; Linux has none).
* Remove the legacy PyInstaller build path; translate the remaining Turkish code comments and log messages; rename the Turkish-named `tools/*-dogrulama` harnesses.
* Translate [DEVICE_CHECKLIST.md](DEVICE_CHECKLIST.md), [CEVIRI_MEMORY.md](CEVIRI_MEMORY.md), the pages in [design/](design/) and [research/](research/), and [brand/BRAND.md](brand/BRAND.md).
* A compatibility matrix filled in by users ([DEVICE_COMPATIBILITY.md](DEVICE_COMPATIBILITY.md)).

## Features

* **Native Rust video decoder & renderer for popped-out (PiP) windows**: replace the per-window WebView2 video pipeline in popped-out app windows with a native Rust Media Foundation (`DXVA`) + Direct3D 11 (`D3D11` / `DirectComposition`) surface, keeping the React/WebView2 UI for the main DeX desktop and settings while cutting ~80–150 MB of RAM per open popped-out window and lowering frame latency.
* **Send PC links to OpenDeX / phone (post-0.9.5)**:
  * *Zero-setup (first)*: a global shortcut (e.g. `Ctrl+Alt+O`) to open the PC clipboard's `https://` link directly in a DeX window or on the phone from any browser/app, plus an optional quiet mini-prompt (5–6 s) when copying a link on the PC (`DeX'te aç | Telefonda aç`).
  * *Windows Share Target*: register OpenDeX as a Windows Share target so Edge/Chrome's Share menu and the Windows 11 share sheet can send URLs directly.
  * *Lightweight browser companion extension (Chrome / Edge / Brave)*: page/link/selection right-click menu ("Open in OpenDeX" / "Open on phone") and one-click toolbar button calling `/api/links/open-on-phone` or an `opendex://` protocol (note: Chrome's omnibox right-click menu is hard-coded in Chromium and cannot be extended by third parties).
* **Game mode** for mirror windows — the product requirements are in [design/GAME_MODE.md](design/GAME_MODE.md). Phase 0 (no finger ever stays stuck after a focus loss or a dropped
  connection, the on-screen D-pad fix) is done; pointer capture, the game bar, key-map profiles and gamepad are not.
* More candidates, by kind of user (clipboard sync, scenes, per-window recording, a first-run wizard…): [PRODUCT_IDEAS.md](PRODUCT_IDEAS.md).
* Opus audio (a saved *Opus* setting falls back to raw sound; the path does not exist yet).
* More than one phone at a time.
