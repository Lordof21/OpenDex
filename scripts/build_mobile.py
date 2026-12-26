"""Builds the phone app (mobile/), signs it and puts it where OpenDeX ships it from.

    python scripts/build_mobile.py            # backend/vendor/opendex-mobile.apk and .json; does nothing when both are current
    python scripts/build_mobile.py --upload   # and into the draft release that release.yml fetches the .apk from
    python scripts/build_mobile.py --dev      # a debug build beside the installed app; not signed by us, not put into vendor/
    python scripts/build_mobile.py --dev --fast    # the same place and name, but as fast as the real app: to judge animations

Needs Node.js, a JDK 21 and the Android SDK (docs/BUILD_AND_RELEASE.md). The signing key never enters the repository or CI:
    OPENDEX_KEYSTORE        path of the keystore
    OPENDEX_KEYSTORE_PASS   its password

The .json is committed, the .apk is not: GitHub's build takes the .apk from the draft release and compares it with the .json.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

ROOT_DIR = pathlib.Path(__file__).parent.parent.resolve()
MOBILE_DIR = ROOT_DIR / "mobile"
VENDOR_DIR = ROOT_DIR / "backend" / "vendor"
APK = VENDOR_DIR / "opendex-mobile.apk"
ABOUT = VENDOR_DIR / "opendex-mobile.json"
PACKAGE = "com.opendex.phone"
# What ends up in the app. The tests and the text for contributors do not, so a change there needs no new version.
SOURCES = ("mobile", "docs/PHONE_APP_PROTOCOL.md", ":!mobile/tests", ":!mobile/*.md")
WINDOWS = os.name == "nt"
# Where Windows compiles: a C++ file's path holds the project's folder twice, and Windows' tools stop at 260 characters.
SHORT_DIR = pathlib.Path(os.environ.get("OPENDEX_MOBILE_BUILD_DIR", r"C:\odx"))
MARK = ".opendex-mobile-build"            # in a folder that this script has made and may empty

sys.path[:0] = [str(ROOT_DIR / "backend"), str(ROOT_DIR / "scripts")]


class BuildError(RuntimeError):
    """What the maintainer has to put right."""


def run(*command: str | pathlib.Path, cwd: pathlib.Path = MOBILE_DIR, **env: str) -> None:
    subprocess.check_call([str(part) for part in command], cwd=cwd, env={**os.environ, **env})


def told(*command: str | pathlib.Path) -> str:
    return subprocess.run([str(part) for part in command], capture_output=True, text=True, encoding="utf-8", check=True).stdout


# --- is there anything to do ---


def source_files(root: pathlib.Path) -> list[str]:
    """The sources as they lie there, committed or not; .gitignore keeps out what is generated."""
    names = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", *SOURCES],
        cwd=root, capture_output=True, check=True,
    ).stdout.decode().split("\0")
    return [name for name in sorted(filter(None, names)) if (root / name).is_file()]     # not one that is deleted, but still in the index


def source_hash(root: pathlib.Path = ROOT_DIR) -> str:
    """Over the names and contents of the sources."""
    digest = hashlib.sha256()
    for name in source_files(root):
        # A checkout on Windows may have other line ends; the app does not.
        digest.update(name.encode() + b"\0" + (root / name).read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return digest.hexdigest()


def sha256(path: pathlib.Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def known() -> dict:
    return json.loads(ABOUT.read_text("utf-8")) if ABOUT.is_file() else {}


def is_current(before: dict, source: str) -> bool:
    return before.get("source") == source and APK.is_file() and sha256(APK) == before["sha256"]


def check_version(before: dict, source: str, version: int) -> None:
    """Android installs only a higher number over an older app, and OpenDeX decides by it."""
    if before and before["source"] != source and version <= before["version_code"]:
        raise BuildError(
            f"mobile/ değişti ama versionCode hâlâ {version}. mobile/app.config.ts'te {before['version_code'] + 1} yap.")


def written_version(config: str) -> int:
    match = re.search(r"^\s*versionCode: (\d+),$", config, re.MULTILINE)
    if match is None:
        raise BuildError("mobile/app.config.ts içinde versionCode bulunamadı.")
    return int(match.group(1))


# --- the build ---


def build_tools() -> pathlib.Path:
    """The newest build-tools of the SDK: apksigner and aapt2."""
    places = [os.environ.get(name) for name in ("ANDROID_HOME", "ANDROID_SDK_ROOT")]
    if WINDOWS:
        places.append(os.path.expandvars(r"%LOCALAPPDATA%\Android\Sdk"))
    for place in filter(None, places):
        found = sorted(pathlib.Path(place).glob("build-tools/*"), key=lambda p: [int(n) for n in re.findall(r"\d+", p.name)])
        if found:
            return found[-1]
    raise BuildError("Android SDK bulunamadı (ANDROID_HOME).")


def short_copy(root: pathlib.Path = ROOT_DIR, keep: bool = False) -> pathlib.Path:
    """The sources in a folder with a short name, and nothing else in it. Returns its mobile/. `keep`: what an earlier build made
    there stays, and only sources that changed are written, so that Gradle builds only what depends on them."""
    if keep and (SHORT_DIR / MARK).is_file():
        return _update(root)
    if SHORT_DIR.exists():
        if not (SHORT_DIR / MARK).is_file() and any(SHORT_DIR.iterdir()):
            raise BuildError(f"{SHORT_DIR} başka bir şeye ait. OPENDEX_MOBILE_BUILD_DIR ile kısa, boş bir klasör göster.")
        shutil.rmtree(SHORT_DIR)
    SHORT_DIR.mkdir(parents=True)
    (SHORT_DIR / MARK).touch()
    for name in source_files(root):
        target = SHORT_DIR / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, target)
    return SHORT_DIR / "mobile"


def _update(root: pathlib.Path) -> pathlib.Path:
    listed = SHORT_DIR / "sources.txt"
    names = [str(name) for name in source_files(root)]
    before = listed.read_text("utf-8").splitlines() if listed.is_file() else []
    for name in set(before) - set(names):
        (SHORT_DIR / name).unlink(missing_ok=True)
    for name in names:
        source, target = root / name, SHORT_DIR / name
        if target.is_file() and target.read_bytes() == source.read_bytes():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    listed.write_text("\n".join(names), "utf-8")
    return SHORT_DIR / "mobile"


def prepared(place: pathlib.Path) -> str:
    """Changes when the packages or the generated Android project have to be made anew."""
    seen = hashlib.sha256()
    for path in [place / "package-lock.json", place / "app.config.ts", *sorted((place / "assets").glob("*")),
                 *sorted((place / "modules").glob("*/expo-module.config.json"))]:
        seen.update(path.read_bytes())
    seen.update(" ".join(sorted(path.name for path in (place / "src" / "locales").glob("*"))).encode())
    return seen.hexdigest()


def long_paths(place: pathlib.Path) -> list[str]:
    """What Gradle needs so that C++ is built by a ninja that knows long paths. The Android SDK's own (1.10) does not."""
    ninja = pathlib.Path(sys.executable).with_name("ninja.exe")
    if not ninja.is_file():
        raise BuildError(f'ninja yok. Kur: "{sys.executable}" -m pip install "ninja>=1.12"')
    script = place.parent / "ninja.init.gradle"
    script.write_text(f"""\
allprojects {{ project ->
  ["com.android.application", "com.android.library"].each {{ id ->
    project.plugins.withId(id) {{
      project.extensions.getByName("android").defaultConfig.externalNativeBuild.cmake.arguments(
        "-DCMAKE_MAKE_PROGRAM={ninja.as_posix()}", "-DCMAKE_OBJECT_PATH_MAX=1024")
    }}
  }}
}}
""", "utf-8")
    return ["--no-daemon", "--init-script", str(script)]       # one that stays would hold on to the folder


def build(dev: bool, fast: bool = False) -> pathlib.Path:
    place = short_copy(keep=dev) if WINDOWS else MOBILE_DIR
    extra = long_paths(place) if WINDOWS else []       # before the slow part
    npm, npx = ("npm.cmd", "npx.cmd") if WINDOWS else ("npm", "npx")
    variant = {"OPENDEX_VARIANT": "dev"} if dev else {}
    project = place / "android"
    stamp, wanted = place.parent / "prepared.txt", prepared(place) if WINDOWS and dev else ""
    if not wanted or not project.is_dir() or not stamp.is_file() or stamp.read_text("utf-8") != wanted:
        run(npm, "ci", cwd=place)
        run(npx, "expo", "prebuild", "--platform", "android", "--clean", "--no-install", cwd=place, **variant)
        if wanted:
            stamp.write_text(wanted, "utf-8")
    pinned = place / "gradle" / "verification-metadata.xml"
    if pinned.is_file():                 # the checksums of every library that Gradle fetches
        shutil.copy2(pinned, project / "gradle")
    kind = "debug" if dev and not fast else "release"
    run(project / ("gradlew.bat" if WINDOWS else "gradlew"), *extra, f":app:assemble{kind.capitalize()}", cwd=project, **variant)
    return project / "app" / "build" / "outputs" / "apk" / kind / f"app-{kind}.apk"


def sign(unsigned: pathlib.Path, tools: pathlib.Path, cert: str) -> pathlib.Path:
    """Expo signs with a debug key that everybody has; this puts our signature in its place."""
    keystore = os.environ.get("OPENDEX_KEYSTORE", "")
    if not keystore or not os.environ.get("OPENDEX_KEYSTORE_PASS"):
        raise BuildError("İmza anahtarı yok: OPENDEX_KEYSTORE ve OPENDEX_KEYSTORE_PASS ayarla (docs/BUILD_AND_RELEASE.md).")
    apksigner = tools / ("apksigner.bat" if WINDOWS else "apksigner")
    signed = unsigned.with_name("opendex-mobile.apk")
    # The password is named and not passed: a command line can be read by every program of this user.
    run(apksigner, "sign", "--ks", keystore, "--ks-pass", "env:OPENDEX_KEYSTORE_PASS", "--v1-signing-enabled", "false",
        "--v2-signing-enabled", "true", "--v3-signing-enabled", "true", "--out", signed, unsigned)
    signer = cert_of(told(apksigner, "verify", "--print-certs", signed))
    if signer != cert:
        raise BuildError(f"Bu anahtarın özeti {signer}, backend/app/companion_key.py'deki ise {cert or 'boş'}.")
    return signed


def cert_of(output: str) -> str:
    found = re.findall(r"certificate SHA-256 digest: ([0-9a-f]{64})", output)
    if len(set(found)) != 1:
        raise BuildError("APK'nın imzası okunamadı ya da birden çok imzası var.")
    return found[0]


def described(badging: str) -> dict:
    """What the finished .apk says about itself, which is what the phone will see."""
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", badging, re.MULTILINE)
    if match is None or match.group(1) != PACKAGE:
        raise BuildError(f"APK {PACKAGE} değil.")
    return {"package": match.group(1), "version_code": int(match.group(2)), "version_name": match.group(3)}


def publish(signed: pathlib.Path, about: dict) -> None:
    """The .json last: it never describes a file that is not there."""
    shutil.copy2(signed, APK)
    ABOUT.write_text(json.dumps({**about, "sha256": sha256(APK)}, indent=2) + "\n", "utf-8", newline="\n")


# --- for GitHub's build ---


def upload(about: dict) -> None:
    import release_github as github

    repo, tag = github.repo_slug(), f"mobile-{about['version_code']}"
    print(f"[mobile] {APK.name} ({APK.stat().st_size / 1e6:.1f} MB, {about['version_name']}) → {repo}, taslak yayın {tag}")
    token = github.find_token()
    base = f"{github.API}/repos/{repo}/releases"
    # A draft has no tag yet, so asking for it by its tag finds nothing.
    drafts = [one for one in github.request("GET", f"{base}?per_page=100", token) or [] if one["name"] == tag and one["draft"]]
    draft = drafts[0] if drafts else github.request("POST", base, token, {
        "tag_name": tag, "name": tag, "draft": True,
        "body": "The signed phone app for .github/workflows/release.yml. Stays a draft: users get it with OpenDeX."})
    for old in draft["assets"]:
        if old["name"] == APK.name:
            github.request("DELETE", f"{base}/assets/{old['id']}", token)
    github.request("POST", f"{github.UPLOADS}/repos/{repo}/releases/{draft['id']}/assets?name={APK.name}", token, file=APK)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dev", action="store_true", help="a debug build beside the installed app")
    parser.add_argument("--fast", action="store_true", help="with --dev: compiled like the real app. Android runs a debug build's code "
                        "uncompiled, so only this one shows how smooth it is; without the development server")
    parser.add_argument("--upload", action="store_true", help="put the .apk into its draft release on GitHub")
    given = parser.parse_args(argv)
    if given.dev:
        print(f"[mobile] hazır: {build(dev=True, fast=given.fast)}")
        return

    from app.companion_key import CERT_SHA256
    from opendex_remote.protocol import PROTO

    source, before = source_hash(), known()
    if is_current(before, source):
        print(f"[mobile] güncel: {before['version_name']} ({before['version_code']})")
    else:
        check_version(before, source, written_version((MOBILE_DIR / "app.config.ts").read_text("utf-8")))
        tools = build_tools()
        signed = sign(build(dev=False), tools, CERT_SHA256)
        about = described(told(tools / ("aapt2.exe" if WINDOWS else "aapt2"), "dump", "badging", signed))
        publish(signed, {**about, "protocol": PROTO, "cert_sha256": CERT_SHA256, "source": source})
        print(f"[mobile] hazır: {APK} ({APK.stat().st_size / 1e6:.1f} MB). backend/vendor/{ABOUT.name} commit'e girer.")
    if given.upload:
        upload(known())


if __name__ == "__main__":
    try:
        main()
    except (BuildError, subprocess.CalledProcessError) as error:
        print(f"[mobile] DURDU: {error}", file=sys.stderr)
        sys.exit(1)
