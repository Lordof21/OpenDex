# Building and releasing

How the installer is made from source, what each build artefact is, and what is — honestly — not verified yet.

> **Platform.** The release pipeline is **Windows-first** (PowerShell helpers, the Android SDK lookup in `backend/java/build.py`, MSVC
> for Nuitka and the `setup.exe`). The Tauri configuration also lists a macOS `.dmg` target; it has not been built or tested. The
> frontend and the backend test suites run anywhere.

## The artefacts

OpenDeX ships **six** things that are built:

| Artefact | Built from | By | Lives in git? | Ends up |
|---|---|---|---|---|
| **UI bundle** | `frontend/src` | `npm run build` (Vite) | no (`frontend/dist/` is ignored) | inside the Tauri app |
| **Backend sidecar** `opendex-backend-<triple>[.exe]` | `backend/app` | `python backend/build_nuitka.py --package-sidecar` (Nuitka → native code) | **no** — a build output, `frontend/src-tauri/binaries/*` is ignored (the folder is kept with a `.gitkeep`) | the installer, started by the Tauri shell |
| **Phone helper** `opendex-tools.jar` | `backend/java/src` | `python backend/java/build.py` (javac + d8) | **yes** — `backend/vendor/opendex-tools.jar` (the backend pushes it to the phone, and runs from a checkout need it) | `vendor/` next to the app |
| **Phone app** `opendex-mobile.apk` (optional for the user) | `mobile/` | `python scripts/build_mobile.py` (Expo + Gradle, then our signature) | **no** — but `backend/vendor/opendex-mobile.json`, which describes it, is | `vendor/` next to the app |
| **Remote control process** `opendex-remote` | `backend/opendex_remote` | `python backend/build_remote.py` (Nuitka, a folder; on a Mac `OpenDeX Remote.app`). Not for an Intel Mac or Linux on ARM: iroh has no library for them | **no** — `backend/dist/` is ignored | `remote/` next to the app, started by the Tauri shell |
| **scrcpy-server** | upstream `v5.2` and a patched build | `backend/scrcpy/build.py`; upstream fetched by `scripts/fetch-scrcpy-server.ps1` | **yes** — `backend/vendor/scrcpy-server-v5.2`, `…-opendex` (+ `.sha256`) | `vendor/` next to the app |

Why binaries are committed for the phone helper and scrcpy-server: the backend must find them in a source checkout, and a rebuild needs an Android SDK most
contributors do not have. The patched server's provenance is auditable: [`backend/scrcpy/patches/`](../backend/scrcpy/patches) are the
five patches (≈ 335 lines of Java) applied to the tagged upstream commit, and `build.py` rebuilds the binary from them and writes the
checksum. See [`backend/scrcpy/README.md`](../backend/scrcpy/README.md) and [../THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## One command

```bash
python scripts/build_release.py                 # all six steps (macOS and Linux: without the phone app)
python scripts/build_release.py --skip-backend  # reuse the sidecar already in frontend/src-tauri/binaries/
python scripts/build_release.py --skip-installer
python scripts/build_release.py --skip-java     # use the committed backend/vendor/opendex-tools.jar (what CI does: no Android SDK needed)
python scripts/build_release.py --skip-mobile   # use the backend/vendor/opendex-mobile.apk that is there (what CI does)
python scripts/build_release.py --obfuscate     # obfuscated JS bundle and jar (see "Hardening", below)
```

Every step either finishes or stops the whole run; nothing is skipped silently:

1. **Java helper** — `backend/java/build.py`: compiles with `javac`, dexes with d8, writes `backend/vendor/opendex-tools.jar`.
   Needs the Android SDK (`platforms/android-*/android.jar`, `build-tools/*/d8`) and a JDK. The jar is not obfuscated; `--obfuscate`
   runs R8 over it instead (`backend/java/proguard.pro`).
2. **Phone app** (Windows) — `scripts/build_mobile.py`, below. Over in a second when nothing in `mobile/` has changed.
3. **UI** — `npm run build` in `frontend/`.
4. **Backend sidecar** — `backend/build_nuitka.py --package-sidecar`: compiles the whole backend (interpreter included) to one native
   binary, verifies that no distinctive source text survived inside it, and copies it to
   `frontend/src-tauri/binaries/opendex-backend-<rustc host triple>.exe` — the name Tauri's `externalBin` expects.
5. **Remote control process** — `backend/build_remote.py`: makes `backend/.venv-remote` with Python 3.12 and the pinned libraries of
   `backend/opendex_remote/requirements.txt`, compiles a folder, and starts the result once with `--version` from another folder. It needs the PyAV
   wheel of [build_ffmpeg_wheel.md](../scripts/build_ffmpeg_wheel.md) in `backend/wheels/` and stops without it; `OPENDEX_WITHOUT_WINDOW_CAPTURE=1` goes on all the same (a single window on the phone is then cut out of the screen, with whatever lies over it). macOS and Linux take PyAV from
   PyPI and have their own lists, `requirements-macos.txt` and `requirements-linux.txt`. On a Mac the result is an app of its own, because the user gives
   the permissions for the pointer and the screen to an app; it is signed here (`APPLE_SIGNING_IDENTITY`, ad hoc without it, and then macOS
   forgets the permissions with every version), and `tauri.remote.macos.conf.json` puts it into `OpenDeX.app/Contents/Library/LoginItems/`.
6. **Installer** — `npm run tauri build` (in `frontend/`): bundles the UI, the sidecar and `backend/vendor/` (as a Tauri *resource*, landing
   next to the installed exe, where `resolve_backend_root()` in `config.py` looks for it) into a `setup.exe`. On Windows
   `src-tauri/tauri.remote.conf.json` adds `remote/`, and the two installers' firewall rule and closing of that process
   (`wix/remote.wxs`, `nsis/remote.nsh`). It is a file of its own because `tauri dev` has to work without the compiled process.

### The backend sidecar

`tauri dev` and `tauri build` start the sidecar if `frontend/src-tauri/binaries/opendex-backend-<triple>` exists. The sidecar is a **build output that
you must rebuild yourself** whenever `backend/` changes and the change should show up in the native app:

```powershell
powershell -File scripts\build-backend-sidecar.ps1      # calls build_nuitka.py --package-sidecar
```

Without a sidecar the shell logs a warning and carries on; you then start the backend by hand (`python -m app.main`). A fresh clone has
no sidecar, which is why `npm run tauri dev` works from the first command as described in [DEVELOPMENT.md](DEVELOPMENT.md).

> The PyInstaller path (`backend/opendex-backend.spec`, `pyinstaller_entry.py`) is the quick route and needs no C compiler:
> `python scripts/build_release.py --pyinstaller` builds the whole chain with it (a minute instead of tens of minutes for the backend
> step) and writes the same `binaries/opendex-backend-<triple>.exe`. It packs bytecode, not native code, and embeds `vendor/` in the exe.
> The source is public, so that is a size/start-time trade-off, not a secrecy one; the Nuitka build stays the default.

### The phone app

Needs Node.js 22.13+, a JDK 21, and the Android SDK 37 with NDK 27.1 (React Native asks for them). Two environment variables name the key:

```powershell
$env:OPENDEX_KEYSTORE = 'D:\keys\opendex.jks'
$env:OPENDEX_KEYSTORE_PASS = Read-Host -MaskInput
python scripts\build_mobile.py            # the .apk and its .json into backend/vendor/; commit the .json
python scripts\build_mobile.py --upload   # the .apk into the draft release `mobile-<version code>`, for GitHub's build
python scripts\build_mobile.py --dev      # a debug build beside the installed app; needs no key
python scripts\build_mobile.py --dev --fast    # the same, as fast as the real app: to judge animations; without the development server
```

* **Windows' 260 characters.** The script copies the sources to `C:\odx` (`OPENDEX_MOBILE_BUILD_DIR` names another short, empty folder) and compiles
  there with a `ninja` that knows long paths: `python -m pip install "ninja>=1.12"`, once, into the Python that runs the script. Windows must allow
  long paths (`LongPathsEnabled`).
* **Version.** Raise `versionCode` in `mobile/app.config.ts` whenever `mobile/` or the message format changed (`version` in `mobile/package.json` when
  users should notice). The script compares the sources with the last build and stops when the number was forgotten: OpenDeX offers an update by it.
* **The key is made once, by the maintainer**, and Android accepts an update only with the same one. Whoever loses it forces every user to remove
  the app and pair again. Keep two copies offline and the password somewhere else; neither goes into the repository, CI or a log.

  ```powershell
  keytool -genkeypair -keystore opendex.jks -alias opendex -keyalg RSA -keysize 4096 -validity 10950
  ```

  The first build then stops and names the certificate's SHA-256: write it into `backend/app/companion_key.py`. OpenDeX installs no app of another signer,
  whatever stands in the `.json`.
* **GitHub's build** has neither the SDK nor the key. The job `mobile-assets` in `release.yml` takes the `.apk` from the draft release and stops when
  its checksum is not the one in the committed `.json`.
* **Gradle's libraries** are pinned by checksum in `mobile/gradle/verification-metadata.xml`. After an upgrade, in `mobile/android/`:
  `./gradlew --write-verification-metadata sha256 :app:assembleRelease`, then copy the file back.

## Hardening of release builds (obfuscation) — and why you may not want it

The project is open source, so the JS bundle and the phone helper are **not obfuscated** by default. What each layer does:

| Layer | What is done |
|---|---|
| Phone helper (Java) | nothing by default (a plain d8 dex). `python backend/java/build.py --obfuscate` runs R8: shrinking, renaming, debug-info stripping |
| UI bundle (JS) | minified only. With `OPENDEX_OBFUSCATE=1`, `javascript-obfuscator`: identifier renaming, compaction and no source maps (`frontend/vite.config.js`). Control-flow flattening, dead-code injection and string-array/split-string encryption are **off**: measured on a hot loop they made the bundle 6–7× slower, which showed up as stutter in the packaged app. The options that fight an inspector (`debugProtection`, `selfDefending`, `disableConsoleOutput`) are off too |
| Backend (Python) | Nuitka native compilation, docstrings stripped, a leak check on the result |
| Shell (Tauri) | `panic = "abort"`; the `devtools` Cargo feature is **on**, so right-click → *Inspect* and F12 work in release builds |

This is *friction, not secrecy*: the project is open source and a determined reader has the source. For the same reason the inspector is
left open and the debugger-hostile obfuscator options are off — a contributor or someone auditing the build should be able to look
inside it. So:

* `npm run build` **does not obfuscate**, and that is what the installer gets. **`OPENDEX_OBFUSCATE=1 npm run build`** turns the JS obfuscator
  on; `python scripts/build_release.py --obfuscate` does it for the JS and the Java dex in a release build.

## Docker

The `docker-compose.yml` stack (API + nginx UI) is for exercising the API and UI packaging, **not** a way to run OpenDeX: the image has no
`adb` and no `vendor/`, so it cannot see a phone. See [DEVELOPMENT.md](DEVELOPMENT.md#docker-ui--api-only).

## Cutting a release

There is no automated release workflow yet. The manual checklist, in order:

1. `main` is green: backend `pytest` + `ruff`, frontend `vitest` + `vite build`, `python scripts/docgen.py --check`.
2. Update [CHANGELOG.md](../CHANGELOG.md); bump the version in `backend/app/version.py` (the reference the app compares with GitHub), `backend/pyproject.toml`, `frontend/package.json` (+ lock), `frontend/src-tauri/Cargo.toml` (+ lock)
   and `tauri.conf.json` — kept equal by hand, but `backend/tests/test_version_sync.py` fails when one is forgotten (the Updates app compares the running version with GitHub's newest release, so a stale number would offer the version already installed). The release notes on GitHub are read by that app: keep the headings **New / Faster / Fixed / Other** (it folds them into sections), the SHA-256 block and licence line last (it files them under "Technical details"), and add `<!-- opendex:security -->` to a release that fixes a security problem (the app then says so). Tags are `vX.Y.Z`; mark a beta as a *pre-release* (stable users never see it).
3. On a Windows machine with the Android SDK, Rust, Nuitka and a C compiler: `python scripts/build_release.py`.
4. **Run the result on a phone.** Open the app, check that the backend started (the boot screen says so), that the helper's health check passes,
   and walk the relevant parts of [DEVICE_CHECKLIST.md](DEVICE_CHECKLIST.md). Right-click → *Inspect* (or F12) should open the WebView inspector.
5. **Licences.** Re-check [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) against the lock files (a new dependency, or a changed licence, is added by hand). The Rust crates for Windows/macOS were
   not inspected when the file was written — run `cargo deny check licenses` (or `cargo about`) on `Cargo.lock`. MIT/BSD/ISC require their notice to accompany a *binary*: `LICENSE`, `THIRD_PARTY_NOTICES.md` and
   `LICENSES/` are bundled as resources of the installer (`tauri.conf.json`) and added to the portable zip (`scripts/publish_download.py`), so they travel with every build;
   keep the files in step with what the build contains.
6. Tag `vX.Y.Z`, attach the `setup.exe`, the portable zip and their SHA-256 to the GitHub release (`derle_tam.bat --release` or `python scripts/release_github.py`; the tag must be the commit the build came from). Sign the installer if you have a certificate (the pipeline does not).

### What is not on record yet

No end-to-end run of the whole chain (Nuitka → sidecar → `tauri build` → the installed `setup.exe` started on a clean machine) is documented, no macOS
bundle has been built, no installer has been code-signed, and reproducible builds are not a goal yet. This page describes the steps as the
scripts implement them. If you build a release, please tell us what broke ([issue form](../.github/ISSUE_TEMPLATE)).
