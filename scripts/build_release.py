"""
OpenDeX Release Build Pipeline — compiles every layer, then produces the installer:
  [1/6] Java daemon   : javac + d8 (backend/java/build.py)
  [2/6] Phone app     : the signed .apk (scripts/build_mobile.py), Windows only; elsewhere the .apk that is there is used
  [3/6] Frontend SPA  : Vite build (minified)
                        (frontend/vite.config.js)
  [4/6] Python backend: Nuitka native-code compilation, copied to frontend/src-tauri/binaries/ as the Tauri
                        sidecar (backend/build_nuitka.py --package-sidecar)
                        `--pyinstaller`: the quick alternative (backend/opendex-backend.spec) — a minute instead of tens of
                        minutes, same sidecar path; it ships the .pyc bytecode, which is fine for a public-source project
  [5/6] Remote control: the process the phone app talks to (backend/build_remote.py); not for an Intel Mac or for Linux on ARM
  [6/6] Installer     : `tauri build` — packages the outputs of steps 1-5 into the signed .msi/.dmg

Each earlier version of this pipeline step either silently skipped on a missing tool (Java) or built an artifact
nobody downstream actually used (the backend step used to land in a release/OpenDeX/ folder that `tauri build`
never reads — the sidecar it really bundled came from a *different*, unobfuscated script). This one script is now
the only path from source to installer; every step either finishes or stops the whole run.
"""
import os
import pathlib
import subprocess
import sys
import time

ROOT_DIR = pathlib.Path(__file__).parent.parent.resolve()
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"
# Nothing is obfuscated by default (the project is open source). `--obfuscate` turns on R8 for the Java dex and the JS obfuscator; the
# variable is set for the whole run because `tauri build` runs `npm run build` itself. See docs/BUILD_AND_RELEASE.md.
OBFUSCATE = "--obfuscate" in sys.argv
if OBFUSCATE:
    os.environ["OPENDEX_OBFUSCATE"] = "1"
USE_PYINSTALLER = "--pyinstaller" in sys.argv
WINDOWS = sys.platform == "win32"
sys.path.insert(0, str(BACKEND_DIR))
from opendex_remote import runs_here  # noqa: E402

HAS_REMOTE = runs_here()
# What `tauri build` packs in addition, by system.
REMOTE_CONFIG = {"win32": "tauri.remote.conf.json", "darwin": "tauri.remote.macos.conf.json"}.get(sys.platform, "tauri.remote.linux.conf.json")


def banner(msg: str):
    print("\n" + "=" * 70)
    print(f"  {msg}")
    print("=" * 70 + "\n")


def step_java():
    banner("[1/6] Compiling the Java daemon (d8)")
    subprocess.check_call([sys.executable, str(BACKEND_DIR / "java" / "build.py"), *(["--obfuscate"] if OBFUSCATE else [])])


def step_mobile():
    banner("[2/6] Building the phone app")
    subprocess.check_call([sys.executable, str(ROOT_DIR / "scripts" / "build_mobile.py")])


def step_frontend():
    banner("[3/6] Building the frontend (Vite)")
    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
    subprocess.check_call([npm_cmd, "run", "build"], cwd=str(FRONTEND_DIR))


def step_backend_sidecar():
    banner("[4/6] Compiling the Python backend to native code (Nuitka) and packaging the sidecar")
    subprocess.check_call(
        [sys.executable, str(BACKEND_DIR / "build_nuitka.py"), "--package-sidecar"],
        cwd=str(BACKEND_DIR),
    )


def _host_triple() -> str:
    out = subprocess.run(["rustc", "-vV"], capture_output=True, text=True, check=True).stdout
    for line in out.splitlines():
        if line.startswith("host:"):
            return line.split(":", 1)[1].strip()
    raise RuntimeError(f"Could not parse 'host:' from `rustc -vV`: {out}")


def step_backend_sidecar_pyinstaller():
    """The same sidecar file `tauri build` bundles (binaries/opendex-backend-<triple>.exe), built from backend/opendex-backend.spec.
    The spec embeds vendor/ in the exe (sys._MEIPASS, see app/config.py), so the sidecar needs nothing next to it."""
    banner("[4/6] Packaging the Python backend with PyInstaller (quick build) as the sidecar")
    dist, work = BACKEND_DIR / "dist" / "pyinstaller", BACKEND_DIR / "build" / "pyinstaller"
    subprocess.check_call(
        [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--distpath", str(dist), "--workpath", str(work),
         "opendex-backend.spec"],
        cwd=str(BACKEND_DIR),
    )
    built = dist / ("opendex-backend.exe" if os.name == "nt" else "opendex-backend")
    if not built.exists():
        raise RuntimeError(f"PyInstaller reported success but the expected output is missing: {built}")
    binaries = FRONTEND_DIR / "src-tauri" / "binaries"
    binaries.mkdir(parents=True, exist_ok=True)
    dest = binaries / f"opendex-backend-{_host_triple()}{'.exe' if os.name == 'nt' else ''}"
    dest.write_bytes(built.read_bytes())
    print(f"[OK] Sidecar ready: {dest} ({dest.stat().st_size} bytes)")


def step_remote():
    banner("[5/6] Compiling the remote control process")
    subprocess.check_call([sys.executable, str(BACKEND_DIR / "build_remote.py")], cwd=str(BACKEND_DIR))


def _rust_path_remap_env() -> dict:
    """Keeps the builder's home / checkout paths out of the shipped exe: rustc embeds absolute source paths (panic locations,
    `file!()`), e.g. `<home>\\.cargo\\registry\\src\\...\\tauri-2.x\\src\\plugin.rs`. `CARGO_ENCODED_RUSTFLAGS` (0x1f-separated, so
    paths with spaces are safe) takes precedence over RUSTFLAGS, so an existing RUSTFLAGS is folded in."""
    home = pathlib.Path.home()
    cargo_home = pathlib.Path(os.environ.get("CARGO_HOME", home / ".cargo"))
    rustup_home = pathlib.Path(os.environ.get("RUSTUP_HOME", home / ".rustup"))
    flags = os.environ.get("RUSTFLAGS", "").split()
    for src, dst in ((cargo_home, "/cargo"), (rustup_home, "/rustup"), (ROOT_DIR, "/opendex"), (home, "/home")):
        flags.append(f"--remap-path-prefix={src}={dst}")
    return {"CARGO_ENCODED_RUSTFLAGS": "\x1f".join(flags)}


def step_installer():
    banner("[6/6] Building the installer (tauri build)")
    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
    # Not in a tauri.windows.conf.json: `tauri dev` would read that too, and stop without the compiled process.
    remote = ["--", "--config", f"src-tauri/{REMOTE_CONFIG}"] if HAS_REMOTE else []
    subprocess.check_call([npm_cmd, "run", "tauri", "build", *remote], cwd=str(FRONTEND_DIR), env={**os.environ, **_rust_path_remap_env()})


def main():
    t0 = time.time()
    banner("OpenDeX release build")

    skip_backend = "--skip-backend" in sys.argv
    skip_installer = "--skip-installer" in sys.argv

    if "--skip-java" in sys.argv:
        # CI (an Android SDK is not on the runner): the committed backend/vendor/opendex-tools.jar is what ships. It is committed together with
        # every change under backend/java/, so it is current in a clean checkout.
        print("\n[INFO] Phone helper build skipped (--skip-java): the committed backend/vendor/opendex-tools.jar is used.")
    else:
        step_java()

    if not WINDOWS or "--skip-mobile" in sys.argv:
        # Neither the SDK nor the signing key is on GitHub's runners; release.yml has put the signed .apk there.
        state = "is used" if (BACKEND_DIR / "vendor" / "opendex-mobile.apk").is_file() else "is MISSING: this build cannot install the phone app"
        print(f"\n[INFO] Phone app build skipped (it is built on Windows): backend/vendor/opendex-mobile.apk {state}.")
    else:
        step_mobile()
    step_frontend()

    if skip_backend:
        print("\n[INFO] Backend compilation skipped (--skip-backend) — the installer step needs a sidecar already")
        print("       in frontend/src-tauri/binaries/ from a previous run, or it will fail.")
    elif USE_PYINSTALLER:
        step_backend_sidecar_pyinstaller()
    else:
        step_backend_sidecar()

    # The quick build is for trying OpenDeX itself: the process of an earlier build will do.
    is_built = (BACKEND_DIR / "dist" / ("OpenDeX Remote.app" if sys.platform == "darwin" else "opendex-remote")).is_dir()
    if HAS_REMOTE and not (is_built and (skip_backend or USE_PYINSTALLER)):
        step_remote()

    if skip_installer:
        print("\n[INFO] Installer step skipped (--skip-installer).")
    else:
        step_installer()

    # download/ gets this build's installer and portable zip (scripts/publish_download.py). Not for the quick PyInstaller
    # sidecar (a build for testing, not for shipping), and never when the installer was skipped.
    if skip_installer or USE_PYINSTALLER or "--no-download" in sys.argv:
        print("\n[INFO] download/ not updated (installer skipped, --pyinstaller build, or --no-download).")
    else:
        import publish_download
        publish_download.publish(since=t0)
        # Publishing a GitHub Release is public: only when asked for (derle_tam.bat --release).
        if "--release" in sys.argv:
            import release_github
            if release_github.main([]) != 0:
                sys.exit(1)
        else:
            print("[INFO] Not uploaded to GitHub (add --release, or run: python scripts/release_github.py).")

    dt = time.time() - t0
    banner(f"Release build finished in {dt:.1f}s")


if __name__ == "__main__":
    main()
