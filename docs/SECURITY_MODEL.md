# Security model

What OpenDeX trusts, what it defends against, how, and — equally important — what it does **not** protect. (To report a vulnerability, see
[SECURITY.md](../SECURITY.md).)

## The one-paragraph version

OpenDeX is a **local** application. A backend on `127.0.0.1` drives your phone over `adb` and serves a UI to a native window on the same
computer. On its own it reaches out only to check GitHub for a newer version (and to fetch Google's adb when you ask it to). The interesting question is therefore not "who on the internet" but
**"what else on this computer can reach that port"** — another web page open in your browser, or another program. Two independent locks
answer those two: an **Origin/Host guard** for web pages and a **bearer token** for programs. Everything that executes on the phone is
gated by a third, **mutual** authentication between the backend and the phone helper.

## Assets and trust boundaries

| Asset | Why it matters |
|---|---|
| **Control of the phone** (touch, keys, shell, files, notifications) | Anyone who can drive it can read messages, move money in a banking app, delete photos. |
| **Notification contents and file contents** | Often one-time codes and private documents. |
| **The secrets**: API token, daemon key, shell token | They are what stops the above from being reachable by "any program". |
| **The computer's files** (file manager) | The backend can read and write what the file manager is allowed to touch. |

**Trust boundary: the operating-system user.** A program running as *you* can read `~/.opendex/*` and talk to `adb` directly; OpenDeX does not
(and cannot) defend against it — it already has everything OpenDeX has. What OpenDeX defends is the **gap between a web page / a different user and
that boundary.**

## Defences

### 1. Web pages: the Origin / Host guard (`api/origin_guard.py`)

CORS alone is not enough for a local server: a "simple" cross-origin request still runs its side effect, WebSockets are not covered by CORS at all (any page
could open `/ws/events` and read every notification), and DNS rebinding makes an attacker's host name resolve to `127.0.0.1`. So every HTTP request and every
WebSocket handshake is checked **before** a route runs:

* an `Origin` header that is not one of the app's own origins (`localhost`, `127.0.0.1`, `opendex.localhost`, `tauri.localhost`, plus
  `OPENDEX_CORS_ORIGINS`) → `403` / WebSocket close `4403`; `Origin: null` is foreign too;
* a `Host` that is not a loopback or `*.localhost` name → refused (DNS rebinding).

Browsers always send `Origin` on cross-origin requests and WebSocket handshakes and cannot forge it. Clients without one (curl, scripts, the Tauri shell) pass
this lock and meet the next.

### 2. Programs: the bearer token (`api/auth.py`)

* One secret per user: 256 random bits in `~/.opendex/api-token` (created `0600`), or `OPENDEX_API_TOKEN` (≥ 32 characters).
* Every `/api/*` request and `/ws/*` handshake presents it (`Authorization: Bearer …`). Where a browser cannot set a header, a WebSocket offers the token as a
  subprotocol and an `<img>` loads a **signed address** (`sig=<expiry>.<HMAC>`: that one address, `GET`, at most 24 h): the token itself is refused in an address. Constant-time comparison; a miss is `401` / close `4401` before any route runs; failures are logged at most once per 10 s.
* It reaches the UI without crossing HTTP: the Tauri shell reads the file (an IPC command) and the Vite dev server reads it at start. Only the Docker/nginx setup
  uses `GET /auth/bootstrap` (off by default, answers the app's own origins only).
* **Bind policy:** listening on anything but loopback is refused unless `OPENDEX_ALLOW_REMOTE=true` **and** the token is set explicitly (a token the backend invented was
  never given to anyone else). There is no TLS; do not expose the port without a reverse proxy.

### 3. Transport hygiene (`api/hardening.py`)

Request bodies are capped (`OPENDEX_MAX_BODY_BYTES`, default 2 MB; chunked bodies refused, `411`), WebSocket messages are capped
(`OPENDEX_WS_MAX_MESSAGE_BYTES`), and every response — refusals included — carries `nosniff`, `no-referrer`, `X-Frame-Options: DENY` and `Cache-Control: no-store`.
The desktop shell and the nginx image add a strict Content-Security-Policy (`default-src 'self'`; scripts from the bundle only; `connect-src` the backend on
loopback; `frame-ancestors 'none'`). Swagger UI (`/docs`) is off unless `OPENDEX_API_DOCS=true`.

### 4. The phone helper: mutual authentication (`device/daemon_auth.py`, `DaemonAuth.java`)

`adb` (uid `shell`) makes the connection to the helper's socket for *any* local program — a web page's `fetch("http://127.0.0.1:28100")` included — so the helper's
own peer-UID check passes for everyone. Since the helper can run shell commands for the backend, it requires proof of a **per-install key** before it reads one byte,
and the backend refuses a "helper" that cannot prove the same key (an impostor that got to the port first must not be sent a Wi-Fi passphrase). The proof is an
HMAC-SHA256 over fresh nonces and a role prefix; the key is never sent and reaches the phone on the *stdin* of the start command, in no argv. Details:
[DAEMON_PROTOCOL.md](DAEMON_PROTOCOL.md#authentication--mutual-hmac-sha256-the-secret-never-travels). Without a key the helper offers **no** shell and **no** file access.

The shell the helper offers takes its command as base64 (it can never be mistaken for protocol), with hard limits (64 KiB command, 8 MiB output, 120 s). An
earlier unauthenticated `exec` command no longer exists.

### 5. The file manager (`fs/`)

* The **PC side** can only touch folders it was granted: by default the user's known folders (`FS_PC_ACCESS=folders`), more only through a native folder picker.
  Widening that scope (`POST /fs/folders`, `/fs/grants`) additionally requires the **shell token** (`X-OpenDex-Shell`, `~/.opendex/shell-token`, readable only by the
  Tauri shell), so a web page or a stray script cannot widen it even with the API token. Narrowing needs nothing extra.
* The **phone side** is limited to `/storage` and `/data/local/tmp` (never `/data/data`, `/proc`, …) by a lexical allow-list **and** again, after resolving links, on the
  phone (`FsPolicy.java`). `..` is resolved before the check; deletion never follows a link.
* Previews are served with a `sandbox` Content-Security-Policy and `nosniff`; previewed bytes live in memory with a byte budget, never on disk.

### 6. Input validation at the boundary (`schemas/identifiers.py`)

Anything that ends up in a shell command line or on the helper's line protocol — package names, host names, media actions, Bluetooth addresses — is validated by a strict
grammar when it enters the API (`schemas/identifiers.py`, and the same patterns again in the daemon client and the Java parsers); a line break in a daemon command is refused at the last gate, because it would *be* a second command.

### 7. Web links in both directions (`windows/page_links.py`)

* **Phone → PC** ("Open on PC"): the address comes from the app's own answer to the system assistant (`assist_content`), is read only when a menu opens or the button
  is pressed (kept 5 s), and is passed to the computer's browser only if it is `https` — no user name in it, no control characters, at most 2048 characters.
* **PC → phone** ("Open on phone"): the address is read from the PC clipboard **only when the button is pressed** (the manual clipboard mode reads nothing otherwise), never
  when its owner marked it private (a password manager), and only when the clipboard is one `https` word. Before it reaches the phone's command line it is **rebuilt** —
  host in ASCII (IDNA), path / query / fragment percent-encoded — and must match a pattern with no quote, space, backtick, backslash, bracket or `|`; the app that opens it
  is named with `-p` (asked of Android with `cmd package query-activities`, never a list of names) so no chooser appears on a screen nobody looks at.
* **A notification's page** ("Open on PC" on a card, in the "…" menu of its Windows notification): the phone helper reads the address out of the notification's own tap intent and
  sends ONE https address, or none (`WebLinks.java`): the whole value must be one address (no space, no embedded JSON), at most 2048 characters, with a path or a query, not an image,
  and the posting app must itself open it (`queryIntentActivities` with its package) — so a CDN banner is never offered. The other extras of the intent are never sent (a payload may
  hold message text). The backend rebuilds it with the same `web_address.clean_https_url` rule; `web_url` is a private key in logs (`privacy.PRIVATE_KEYS`).
* **A link copied on the phone** (clipboard mode "Suggest links", the default for a settings file with none saved; also "Automatic"): the phone's clipboard is **read** when it changes,
  dropped at once unless it is one web address — an https address, or a site written without its scheme (`chatgpt.com`), which is opened over https (not private-marked, at most 4096 bytes), and the address is kept only in memory and in the event to the window — never in a log,
  never on disk, never written to this PC's clipboard. Choose "Off" to read nothing by itself. The clipboard row's "last copied" line says which phone app was in front and, for an address,
  its SITE (`GET /api/clipboard` → `last.package`, `last.host`) — never the address or any other content.
* Logs name the site (`privacy.host_only`), never the page.

### 8. The phone app and the remote control process (`opendex_remote/`, `mobile/`) — optional

Nothing in this section exists before the user installs the phone app and pairs it. A paired phone moves the pointer and types on **this computer**, so it gets a
process, a key and a permission of its own, apart from the backend and its token. The message format is in [PHONE_APP_PROTOCOL.md](PHONE_APP_PROTOCOL.md).

| Door | Who can reach it | How a caller is known | Limits |
|---|---|---|---|
| Remote control process, TCP `127.0.0.1:28120-28122` | every program here; on the phone, through `adb reverse`, every app | mutual HMAC-SHA256 with the pairing's 256-bit key, over fresh nonces, **the port** and the channel | 8 unproven connections, 2 KB each, 3 s; a wrong proof is answered by silence after 500 ms |
| The same, UDP `28120` on the local network | everybody in that network | the iroh endpoint identity (Ed25519 over TLS 1.3); an unknown one is closed before any message | open only while a phone is paired; the installer's firewall rule: local subnet, private and domain networks. Everywhere else only a paired phone's own address can answer, after this PC has knocked there |
| adb's port behind the app, TCP `127.0.0.1:28130-28132` | every program here, as with adb itself | adb's own key, which the phone asks for as ever | open only while the encrypted line is in use; leads to the phone's adbd and nowhere else |
| `TunnelService` in the app | adb's `shell` user | Android's `DUMP` permission | connects to the phone's own `127.0.0.1` only |
| Channel `host` of the TCP door | the backend | the same HMAC with the API token as the key | pairing, permission, status; no input |
| `content://com.opendex.phone.door` in the app | adb's `shell` user | Android's `DUMP` permission **and** the caller's uid | 64 KB a call |
| Notification access of the app (`ReplyListener`) | nobody from outside; its `reply` call goes through the door above | as above, and only after you switched the answers on in OpenDeX | looks at the one notification it is asked to answer, never at what is posted; a text goes out only if the notification still belongs to the same chat; each answer has a number and is sent once |
| The pad over a locked phone | whoever holds the phone | nothing, so it is off until you switch it on in OpenDeX | the pad alone; the other screens need the phone unlocked |
| "Send to PC" in the phone's share sheet (`ShareActivity`) | every app on the phone, with a press of the user | nothing: a card shows what goes where | 50 files of 20 GB, a text of 1 MB; an address of the app's own files is refused; on the PC only into `Downloads\OpenDeX`, under a cleaned name, never over another file, marked as coming from the internet and never opened |
| `opendex://pair` in the app | every app and web page on the phone | a link that the app's own camera did not read asks the user first, because the PC behind it could be anybody's; then a code from the screen of the PC: single use, 120 s; the phone shows four digits and **the person at the PC types them** (three tries); the PC never shows them | one code at a time |

* **An app on the phone that takes the port first** and passes every byte on to the PC fails: `adb reverse` then lands on the next port, and the port is part of the proof.
* **A browser page** that posts to the TCP door is hung up on at its first byte: no HTTP is spoken there.
* **Two gates stand before every input**: the phone's own permission (switched off in Settings or at the icon beside the clock, it counts at once and lets go of a button
  that is held) and the desktop's state. While the lock screen or a User Account Control question has the desktop, nothing is sent to Windows. The process never runs with
  administrator rights, so an administrator's window cannot be controlled from the phone, and the phone says so.
* **Whoever sits at the PC sees it.** While a phone is connected an icon stands beside the clock, also when OpenDeX is closed, and ends the connection with one click.
* **The app OpenDeX installs** has to match a checksum and the signing certificate written in the source (`app/companion_key.py`). An app of the same name with another
  signature is reported as foreign and gets no key. Nothing is installed without a press.
* **The keys.** On the PC `~/.opendex/remote/pairs.json`, readable by the user; on the phone encrypted by the Android Keystore and left out of backups. Unpairing removes
  both and cuts the connection. The key travels once, over adb; with a QR code none travels at all.
* **What is protected on the way.** The wireless line between the app and the PC is encrypted end to end. Pictures of the phone's windows come over adb.
  Through the app (Device Center › Wi-Fi) adb runs inside that encrypted line; with plain `adb tcpip` (port 5555) it is **not** encrypted.
  Unless Android's wireless debugging is on, the encrypted way needs 5555 open on the phone too: nothing of the session goes over it, but
  others in the network can still knock there, and the phone then asks you. The app's own TCP line is never laid over a wireless adb connection.
* The process's log (`~/.opendex/logs/remote.log`) holds error names, counters, versions and the phone's model. No key, address, file name, window title or typed text.

## What OpenDeX changes on the phone

Honesty matters more than reassurance here. While it runs, OpenDeX does the following to the phone:

| Change | Persistent? | Restored? |
|---|---|---|
| Virtual displays (one per window) and the apps launched on them | no — they disappear with the session | n/a |
| Screen density / size of a **virtual display** and per-task density overrides | tied to the display / task | yes, with the display; `wm density reset` on request |
| `stay_on_while_plugged_in = 7` (so the phone does not sleep while windows are open and charging) | while windows are open | **yes** — your own value is restored when the last window closes, the phone is unplugged or the backend exits; the original is kept on the phone (`opendex_stay_on_original`) so a crash is repaired at the next start |
| Panel switched off (option *screen off while mirroring*) | while it runs | **yes** — restored 30 s after the last client leaves, at shutdown, and (via a marker file) at the next start after a crash |
| **Developer multi-window settings**: `global enable_freeform_support=1`, `global force_resizable_activities=1`, `secure force_resizable_activities=1`, `global enable_non_resizable_multi_window=1`, `global force_desktop_mode_on_external_displays=0`, `global overlay_display_devices=none`, `wm set-multi-window-config --supportsNonResizable 1` | **yes — they stay** | **no — not reverted today** |
| **Multi-app sound** (the audio service's "several apps play at once" flag, set through `IAudioService.setMultiAudioFocusEnabled`; [design/MULTI_APP_SOUND.md](design/MULTI_APP_SOUND.md)) — only after you agree (default policy *Ask*), or while OpenDeX windows are open if you chose *Always* | no — it is the audio service's run-time state (a reboot clears it) | **yes** — the previous value is restored when the last window closes, the phone is unplugged or the backend exits; a note of it is kept on the phone (`global opendex_multi_focus_original`) so a crashed session is undone at the next connection. If the flag was already on, OpenDeX never touches it |
| Quick toggles you press (Wi-Fi, Bluetooth, mobile data, torch, mute, airplane mode, rotation lock) and Wi-Fi "disconnect" / "forget" | as you asked | n/a |
| Files in `/data/local/tmp` (helper jar, scrcpy-server jar, its log) | until removed | no |

The **developer multi-window settings** are what make freeform windows and non-resizable apps work on a virtual display. They are ordinary Android
developer options, persist across reboots, and can change how multi-window behaves on the phone itself afterwards. To undo them:

```bash
adb shell settings delete global enable_freeform_support
adb shell settings delete global force_resizable_activities
adb shell settings delete secure force_resizable_activities
adb shell settings delete global enable_non_resizable_multi_window
adb shell settings delete global force_desktop_mode_on_external_displays
```

Restoring them automatically (or offering a "reset phone settings" action) is on the [roadmap](ROADMAP.md).
OpenDeX does **not** touch the phone's gesture/navigation settings and installs nothing by itself. Its own app is optional: it comes after a press, and "Remove" in
Settings › Phone uninstalls it.

## What OpenDeX stores on the computer

| | |
|---|---|
| `~/.opendex/api-token`, `daemon-token`, `shell-token` | secrets, mode `0600` from the first byte (POSIX); on Windows modes mean little and the per-user profile directory is the protection |
| `~/.opendex/settings.db` | settings, window layouts, remembered devices (model, last IP:port), file-manager favourites and transfer history |
| `~/.opendex/remote/pairs.json` | the paired phones: name, model, their key, this PC's identity on the wireless line. Mode as above; not part of a diagnostic report |
| `logs/` | rotating logs (10 MB × 5; files older than 7 days are deleted at start, the folder is kept under 150 MB): package names, window ids, adb command *categories*, errors. Notification **text is not logged** (only its length). Review before sharing a log publicly. |
| memory only | notification contents, previewed file bytes, thumbnails |

No account, no cloud, no analytics, no crash reporter. The one thing OpenDeX asks the internet on its own is the **new-version check**: an HTTPS request to `api.github.com` for the repository's release list, carrying only `User-Agent: OpenDeX/<version>`. It is on by default (nothing is asked first; this page, INSTALL.md and the Updates app say so), can be switched off in the Updates app and for good with `OPENDEX_UPDATE_CHECK=0`, uses the system certificate store and proxy settings, accepts redirects only to the same host, and caps the answer at 2 MB. **OpenDeX never downloads, installs or runs an update**: the answer is shown as text (release notes are drawn by a small Markdown subset that produces no HTML and opens only `https://` links, in the user's own browser). The other outbound request is the boot screen's adb install (see above), which the user starts by hand.

## Known limits and non-goals

* **Connecting by itself** (`wireless/auto_connect.py`) goes only to the one phone this computer has already paired with, over Android's own paired and
  encrypted wireless debugging; it never pairs, and it stops when several phones are paired or the user disconnected.
* **Same-user malware is out of scope** (see the trust boundary above).
* **The phone's `adb` access is total.** Anyone who can authorise USB/wireless debugging on your phone (or pair a QR code you show) controls it; the Wireless-debugging
  pairing codes OpenDeX shows are the same ones Android would show — keep the QR off screenshots.
* **The release binaries are not obfuscated** ([BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md#hardening-of-release-builds-obfuscation--and-why-you-may-not-want-it)).
  Obfuscation would be friction for casual copying, not a security control; none of the defences above depends on it.
* **No TLS, no multi-user separation** on the loopback API.
* The security headers/CSP are tested; the Tauri capability set and the Windows ACL on the token files are **not** independently audited.

## Reviewing the code

Start here: `api/auth.py`, `api/origin_guard.py`, `api/hardening.py`, `device/daemon_auth.py`, `java/…/DaemonAuth.java`, `java/…/ShellWire.java`, `fs/roots.py`,
`fs/providers/phone.py`, `java/…/FsPolicy.java`, `schemas/identifiers.py`; for the phone app `opendex_remote/line_tcp.py`, `qr.py`, `session.py` and `mobile/…/door/ShellDoor.java`. Their tests: `test_api_auth.py`, `test_origin_guard.py`, `test_daemon_auth.py`,
`test_java_pure_classes.py`, `test_fs_*.py`, `tests/remote/`.
