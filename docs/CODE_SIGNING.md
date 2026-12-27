# Code signing (Windows)

Releases up to 0.9.5 are **unsigned**. This is how a signed release is meant to work once the SignPath Foundation grants free code
signing to the project ([signpath.org](https://signpath.org/)); nothing here is active until then.

## What signs what

* [`.github/workflows/release.yml`](../.github/workflows/release.yml) builds the installer and the portable package on a GitHub-hosted
  Windows runner (the only origin SignPath accepts), starts the packaged backend once as a smoke test and uploads the two files as the
  artifact `opendex-unsigned`.
* The `sign` job sends that artifact to SignPath. [`.signpath/artifact-configuration.xml`](../.signpath/artifact-configuration.xml) says
  what is signed: the `setup.exe`, and `opendex.exe`, `opendex-backend.exe` and `remote/opendex-remote.exe` inside the portable zip. Nothing else (no third-party file).
* The `release` job puts the result in `download/`, writes `SHA256SUMS.txt` for exactly those files and creates a **draft** release with
  `scripts/release_github.py`. The release notes are written by hand, then the draft is published.

The jar the phone runs (`backend/vendor/opendex-tools.jar`) is not built in CI (there is no Android SDK on the runner): the committed one
ships. It is committed together with every change under `backend/java/`.

The phone app (`vendor/opendex-mobile.apk`) is not built on GitHub either: it is built and signed with its own Android key on the maintainer's PC and
fetched from a draft release (see [BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md#the-phone-app)). The `setup.exe` that SignPath signs contains it. **Ask
about this in the application**: if SignPath does not accept it, the `.apk` has to be built on GitHub too, and its key becomes a protected secret there.

## One-time setup (after the application is approved)

1. In SignPath, create the project and note its **organization id**, **project slug** and **signing policy slug**
   (e.g. `release-signing`, with *manual approval* on and the GitHub Actions *trusted build system* linked).
2. Paste `.signpath/artifact-configuration.xml` as the project's artifact configuration (make it the default one).
3. In the repository's *Settings › Secrets and variables › Actions*:
   * secret `SIGNPATH_API_TOKEN` — the token of the SignPath CI user;
   * variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`.
4. Install the SignPath GitHub App on the repository if SignPath asks for it.
5. Replace the "applying for…" paragraph of the README's *Code signing policy* with the attribution line SignPath gives
   (*Free code signing provided by SignPath.io, certificate by SignPath Foundation*), and say in the release notes that the files are signed.

Cut a release: bump the version everywhere (see [BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md)), push the commit, then push the tag
`v<version>`. Approve the request in SignPath, wait for the draft release, write its notes, publish.

## Things to check on the first real run

This workflow has not been run yet. Check, in this order:

* The runner builds the backend with Nuitka (about 20–40 minutes) and `tauri build` finds WiX.
* What the SignPath action leaves in `signed/` (a zip of the same shape, or the files themselves): the `release` job's *Checksums* step
  assumes the files are `*-setup.exe` and `*_portable.zip` directly in the downloaded artifact.
* The installer is signed as a whole, but the executables *inside* it were packed by Tauri before signing, so they are not signed
  there; only the portable package carries signed executables. Signing them before packing would need a two-pass build.
* SmartScreen still builds a reputation over time; a signature alone does not remove its warning on day one.
