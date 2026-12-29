# The phone app and the PC — protocol

> **Audience: contributors.** This is the *internal* protocol between the OpenDeX phone app (`mobile/`) and the remote
> control process on the PC (`backend/opendex_remote/`). It is the only written source of the message format: when the code
> and this file disagree, this file is corrected first and the code follows. It is not a public API.

Three implementations follow it, and one file of examples keeps them equal:

| Side | File | Covers |
|---|---|---|
| PC | `backend/opendex_remote/protocol.py` | all frames, all fields the phone sends |
| Phone, native | `mobile/modules/opendex/…/link/Wire.java`, `Handshake.java` | all frames, the handshake |
| Phone, screens | `mobile/src/protocol.ts` | all fields the PC sends |
| Examples | [`phone_app_vectors.json`](phone_app_vectors.json) | read by the tests of all three |

## Lines and channels

| Line | How it is set up | Where trust comes from |
|---|---|---|
| **USB** | The PC listens on `127.0.0.1`, on one of the three TCP ports. `adb reverse` gives the phone the **same** port number on its own `127.0.0.1` | Mutual HMAC proof, see [Handshake](#handshake) |
| **Wireless** | iroh, direct UDP. No relay, no discovery server, no DNS | iroh endpoint ids (Ed25519), TLS 1.3, post-quantum key exchange only |

| Channel | Direction | On USB | On iroh | Carries |
|---|---|---|---|---|
| `control` | both | first TCP connection | first bidirectional stream, opened by the phone | JSON messages, touch frames, still pictures |
| motion | both | inside `control` | datagrams | pointer, scroll, zoom, heartbeat; the pointer's place in the picture |
| `video` | PC → phone | its own TCP connection | its own stream | video configuration and frames |
| `file` | phone → PC | one TCP connection per file | one stream per file | file chunks |
| `adb` | both | — | the only stream of a connection of its own | the bytes between the PC's adb and the phone's adbd, see [adb through the app](#adb-through-the-app) |
| `host` | both | TCP, this PC only | — | the OpenDeX backend asking the remote control process |
| `pair` | both | — | one stream | pairing by QR code |

* `TCP_NODELAY` is on for every connection.
* The PC may have Windows, macOS (Apple silicon, 14 or newer) or Linux (x86-64). What differs is said in [`state`](#state).
* The phone calls the PC, but Windows' firewall drops a call that nobody expects, on a public network always. So the PC **knocks** at every paired
  phone that is not connected: a QUIC connection to its `phone_udp_ports`, at the addresses where adb saw it the last time and at the PC's
  gateway, which is the phone when the PC is on its hotspot. The firewall then takes what comes from there for an answer. After a change
  (the PC starts, wakes up or joins a network; the phone goes) that is every 2 seconds for a minute, then every 10 to 60 seconds.
* An app in the background waits for the knock and sends nothing itself. It accepts the connection, looks whose it is and lets the PC end it.
  With the ALPN `opendex-phone/wanted` the PC wants the app to come: OpenDeX runs without its phone, or the PC has just started.
  With `opendex-phone` it only says that it is here; then the app comes if it has not been at this PC since it joined the network.
  It comes with a `control` of its own, stays up to 20 seconds, starts the [tunnel](#adb-through-the-app) if adb waits for it, and says `bye` with `background`.
* While a QR code is open the PC also knocks at every phone that adb sees. The connection is always the phone's, with the same proofs.
* `video` and `file` open only after `control` is ready. When `control` closes, everything closes.
* Motion may be lost. Every packet carries the **total** way since the gesture began, so the next one repairs the loss.

## Frames

On a reliable channel every message has the same header: **type** (1 byte), **length** (4 bytes), then the body. A datagram has no
length: type (1 byte), then the body. Every number in this protocol is big-endian.

| Type | Name | Body, bytes | Phone → PC on | PC → phone on |
|---|---|---|---|---|
| `0x01` | JSON | 2 to `json`; before the handshake is over, 2 to `greeting_json` | `control`, `host`, `pair`; the handshake of every channel | the same |
| `0x02` | motion | exactly 20 | `control`, datagram | — |
| `0x03` | touch | 16 to 80 | `control` | — |
| `0x04` | cursor | exactly 10 | — | `control`, datagram |
| `0x05` | beat | exactly 4 | `control`, datagram, `adb` | — |
| `0x10` | video configuration | 10 to 1,024 | — | `video` |
| `0x11` | video frame | 34 to `video` | — | `video` |
| `0x12` | picture | 4 to `image` | — | `control` |
| `0x20` | file chunk | 1 to `file` | `file` | — |
| `0x21` | end of file | exactly 32, SHA-256 of the whole file | `file` | — |
| `0x30` | tunnel | 1 to 65,536 | `adb` | `adb` |

**Rules for a reader**

1. The type and the length are checked **before** memory is reserved for the body. An unknown type, a type that does not belong to
   this channel and direction, or a length outside the table closes the connection with `bad_frame`.
2. A JSON body is one UTF-8 object with a text field `t` of 1 to 24 characters, the message's name. Anything else is `bad_frame`.
3. An unknown name and an unknown field are **not** errors. They are ignored: version tolerance rests on this.
4. A missing required field, a wrong type or a value outside its limit drops that message only: `bad_message`. If the message carried a
   valid `rid`, the answer is a `result` with that code. The connection stays open.
5. A binary body with a legal length but an impossible value (an unknown `mode`, a finger id above 9) is dropped like rule 4.
6. A stream that ends, inside a frame or between two, is a closed connection and not an error of the format.

### Binary bodies

**`0x02` motion, 20 bytes**

| Field | Type | Meaning |
|---|---|---|
| `mode` | u8 | 0 pointer, 1 scroll, 2 zoom, 3 raw (game mode) |
| `flags` | u8 | bit 0: last packet of the gesture, only a hint: `end` ends it. Other bits are 0 and ignored |
| `gesture` | u16 | Gesture number. Grows by 1 with every gesture, and inside a gesture when `mode` changes. 65,535 is followed by 0 |
| `seq` | u32 | Starts at 0 in every gesture, grows by 1 per packet |
| `time` | u32 | Low 32 bits of the phone's `uptimeMillis` when the finger was sampled |
| `x`, `y` | i32 | **Total** way since the gesture began. Pointer and scroll: thousandths of a millimetre after the speed curve. Raw: the same without the curve. A scroll's way is the content's: positive `y` moves it down, positive `x` to the right. Zoom: `x` is the natural logarithm of the scale in millionths, `y` is 0 |

**`0x03` touch:** `view` u32, `frame` u32 (the video frame that was under the finger), `count` u8 (1 to 10), `reserved` u8, then 6 bytes per
finger: `id` u8 (0 to 9, no id twice), `phase` u8 (0 down, 1 moved or resting, 2 up, 3 cancelled), `x` u16, `y` u16 (share of the
picture, 0 to 65,535). Every finger on the screen is in every frame. The length must match `count`, otherwise `bad_frame`.

**`0x04` cursor:** `seq` u32, `x` u16, `y` u16 (share of the picture), `shape` u8 (0 arrow, 1 hand, 2 text, 3 horizontal size, 4 vertical size,
5 diagonal `\`, 6 diagonal `/`, 7 move, 8 busy, 9 not allowed, 255 other), `visible` u8.

**`0x05` beat:** `count` u32. Sent every `beat_ms` while the PC holds something for the phone (a button, Alt for the switcher, Ctrl for a zoom), unless a motion or touch frame went out in that interval.

**`0x10` video configuration:** `view` u32, `codec` u8 (1 H.264, 2 HEVC), `reserved` u8, `width` u16, `height` u16, then the decoder header (Annex B).

**`0x11` video frame:** `view` u32, `frame` u32, `time` u64 (microseconds), `flags` u8 (bit 0: key frame), `left`, `top`, `right`, `bottom` i32 (the
rectangle of the PC desktop this frame shows, virtual desktop pixels), then Annex B data. 33 bytes before the data.

**`0x12` picture:** length of the slot name u8, the slot name (ASCII, 1 to 64), `format` u8 (1 JPEG, 2 PNG), then the picture.

## Handshake

The first messages of every channel. Work begins after step 4.

1. phone → PC `hello`
2. PC → phone `challenge`, or `refused`
3. phone → PC `auth`. The phone checks the PC's proof first; if it is wrong it closes the connection and tries another port
4. PC → phone `ready`, or `refused`

| Message | Fields |
|---|---|
| `hello` | `proto`, `proto_min` 1 to 65,535 · `app` version code · `phone` 16 hex · `ch` one of `control`, `video`, `file`, `adb`, `host`, `pair` · `nonce` 32 hex. With `video` also `view` (u32), with `file` also `file` (16 hex), with `pair` also `endpoint` (64 hex), `model` (up to 60 characters), `code_proof` (64 hex) |
| `challenge` | `proto`, `proto_min` · `pc` 16 hex · `nonce` 32 hex · `proof` 64 hex |
| `auth` | `proof` 64 hex |
| `ready` | On `control`: `state` ([below](#state)) · `limits` with `json`, `image`, `file` · `pc_name` up to 60 characters · `pc_version` up to 20 · `wol` with `mac` (up to 8) and `broadcast` · `endpoint` 64 hex · `addrs` up to 8 `ip:port`. On the other channels: no field |
| `refused` | `code` ([below](#error-names)) · `need` (`app` or `pc`), only when the versions do not fit |

* Hex is always lower case. `endpoint` is empty and `addrs` is an empty list while the PC has no wireless line.
* `phone` is 16 zeros on the `host` channel, where the caller is not a phone.
* On iroh both endpoint ids are already proven: the `proof` fields are empty text and `auth` is still sent, so there is one code path.
  The PC compares the connected endpoint id with the one stored for `phone`. On TCP an empty proof is a wrong proof.

**Proofs.** HMAC-SHA256, written as 64 lower-case hex digits. The key is the 32 raw bytes of `link_key`, made at pairing; on `host` it is the UTF-8
text of the backend's API token.

```text
PC's proof      pc|<phone's nonce>|<PC's nonce>|<port>|<channel>
phone's proof   phone|<PC's nonce>|<phone's nonce>|<port>|<channel>
```

`<port>` is the local port of the PC's socket and the remote port of the phone's. **Why it is in the proof:** another app on the phone could take
`127.0.0.1:28120` first and pass every byte on to the PC. `adb reverse` then lands on the next port, the two sides see different numbers, and
the relayed proof fails. This is why the two port numbers are always the same.

**When a refusal comes.** `unknown_phone` and `busy` in step 2. `proto_app_old` and `proto_pc_old` only in step 4, after the phone proved itself. After
`proto_app_old` the connection stays open for 3 seconds and accepts only `update.ask`, so the request that starts an update is never anonymous.

**Limits.** A handshake that is not over after `greeting_ms` is closed. At most 8 connections wait unproven; the ninth is closed at once. A wrong
proof is answered by silence: the connection closes after 500 ms.

**Frozen.** The fields of the messages above, the text of the proofs, the frame header and `update.ask` never change and never move, in any version.
The oldest app can always say why it does not work.

## Versions

* `proto` is the version a side speaks, `proto_min` the oldest it still understands. Both are 1 today.
* A new message or a new field does **not** raise the version. Removing a field, changing a meaning or changing a binary body does.
* A new value of an existing choice (a new `state.lock`, a new error name) raises it too, and is sent only to a side that speaks at least that version: a
  reader drops a message whose choice it does not know.

## Messages

All of them are JSON on `control`. ↑ phone to PC, ↓ PC to phone. The name is the field `t`.

* Numbers are JSON integers, without fraction or exponent. `count` in the tables means 0 to 2,147,483,647. Text limits count Unicode characters.
* A message with `rid` (1 to 2,147,483,647, chosen by the phone, growing) is answered by exactly one `result`. Without an answer after `reply_ms`
  (`slow_reply_ms` for `devret.move` and `go`) the sender reports `timeout`. It never repeats the request by itself.

### Phone → PC

| Name | Fields | When |
|---|---|---|
| `bye` | `reason`: `user`, `background`, `sleep`, `shutdown`, `replaced`, `cut`, `unpaired` | Closing on purpose. Both directions. With `unpaired`, which only the phone says, the user has forgotten this PC in the app: the PC forgets the phone too and closes its [tunnel](#adb-through-the-app). The app ends that by itself as well, also when the PC cannot be told |
| `ping` | `n` count · optional `at` and `heard` u32: the phone's clock (as in motion) when this ping left and when the `pong` before it arrived. With its own two times the PC knows how far the clocks are apart | Every `ping_ms` |
| `surface` | `name`: `pad`, `pc`, `devret`, `view`, `none` | The visible screen changed |
| `press` | `b`: `left`, `right`, `middle` · `down` bool · `g` 0 to 65,535 · `s` u32 · `x`, `y` i32 | A mouse button goes down or up |
| `end` | `g`, `s`, `x`, `y` as in `press` · `mode` 0 to 3 | A pointer, scroll, zoom or raw gesture is over |
| `swipe` | `fingers` 3 or 4 · `dir`: `up`, `down`, `left`, `right` | Three fingers up or down, four sideways |
| `switcher` | `phase`: `start`, `step`, `end`, `cancel` · with `step` also `n` -1 or 1 | Three fingers sideways |
| `launcher` | — | Tap with four fingers |
| `key` | `key` ([below](#key-names)) · `mods`: up to 4 of `ctrl`, `alt`, `shift`, `win`; a repeated one counts once | Special key or shortcut |
| `text` | `n` count, growing · `del` 0 to 500 times Backspace, an emoji with all its parts counting once · `ins` up to 1,000 characters | Typing |
| `volume` | `src` source id · `level` 0 to 100 · `final` bool · `n` count, growing | Volume, at most `volume_per_s` |
| `seek` | `rid` · `src` · `to` ms, 0 to 2^53 | Once, when the fingers lift |
| `media` | `rid` · `src` · `act`: `toggle`, `jump`, `route`, `prev`, `next` · with `jump` also `by` -10,000 or 10,000 ms · with `route` also `to`: `pc`, `phone`, `both` | Player buttons; `route` only for a source that has `where`, `prev` and `next` only where the `video` of the source has them |
| `arrows` | `rid` · `src` · `n` -12 to 12 | A player that does not tell its position |
| `win.list` | `thumbs` bool · `w` 120 to 480 pixels | The window list opens or is pulled |
| `win.close` | `rid` · `id` window id | Card menu |
| `view.open` | `rid` · `kind`: `window`, `screen`, `lens` · with `window` also `id` · `w`, `h` 1 to 16,384 pixels · `density` 1 to 2,000 dpi · `mobile` bool · `codecs` 1 to 8 names. The `data` of its `result` is `view`, the number of the picture | A card is tapped |
| `view.resize` | `view` u32 · `w`, `h` | Once after the phone was turned |
| `view.set` | `view` · `mobile` bool · `input`: `mouse`, `touch` | The strip |
| `view.close` | `view` | Leaving the picture |
| `view.key` | `view` | The decoder needs a key frame, at most every 500 ms |
| `strip` | `act`: `next`, `prev`, `tab_next`, `tab_prev`, `tab_new`, `tab_close`, `back`, `home`, `recents` | Buttons that depend on the program |
| `devret.list` | — | The Devret tab opens |
| `devret.move` | `rid` · `id` OpenDeX window id, up to 100 characters · `to`: `phone`, `pc` | Move an app window |
| `go` | `rid` | Take the front app and lock the PC |
| `power` | `rid` · `act`: `lock`, `sleep`, `cancel` | Status sheet |
| `opendex.start` | `rid` | Start OpenDeX |
| `opendex.repair` | `rid` | OpenDeX tries at once whatever is missing between it and the phone, also after the user has disconnected it. Only for a PC that sends `phone` in its state |
| `file.offer` | `file` 16 hex · `name` 1 to 200 characters · `size` 0 to 2^53 · `mime` up to 100 · `kind`: `file`, `text`, `link` · optional `pick` 16 hex | A file's turn has come |
| `file.cancel` | `file` | The user gave up |
| `file.show` | `rid` · `file` | A finished file is tapped |
| `pick.done` | `pick` 16 hex · `files` up to 100 file numbers, empty when nothing was chosen | Camera or picker closed |
| `prefs` | `feel` bool · optional `own` bool: a touchpad is in front, so OpenDeX switches the phone's shortcuts for three fingers off (`device/three_fingers.py`) | After connecting and when it changes |
| `update.ask` | `rid` | "Update" on the phone |

Source ids are 1 to 300 characters, window ids are `w` and 1 to 16 hex digits.

### PC → phone

| Name | Fields | When |
|---|---|---|
| `bye` | `reason`, as above | Closing on purpose |
| `pong` | `n` of the ping | At once |
| `state` | [below](#state) | After connecting and on change, at most every 100 ms |
| `sources` | `items` up to 24 [sources](#source) · `volume`, `video`: id of the default source or `null` | After connecting, on change; for the position at most once a second |
| `windows` | `items` up to 60 [windows](#window) | After `win.list`, and while the list is open when a window opens or closes |
| `devret` | `phone`: `this`, `other`, `none`: which phone OpenDeX is connected with · `items` up to 30 [entries](#devret-entry), empty unless it is `this` | After `devret.list`, and on change while the tab is open. The icons follow as pictures, each once per connection |
| `view.opened` | `view` u32 · `w`, `h` · `context` (see window) · `input`: `mouse`, `touch` · `resizable` bool · `secure` bool: parts of it may be black | The picture is ready, just before the `result` of `view.open` |
| `view.behind` | `view` · `on` bool | Only where the picture is a place on the PC's screen: another program's window lies over the window, or no longer does. The picture stands still meanwhile, and the next touch or click brings the window to the front instead of reaching it |
| `view.closed` | `view` · `code` | The picture ended, unless the phone has asked for it. While the PC's screen is locked it only pauses |
| `caret` | `editable` bool · `password` bool | Within 400 ms after a click or a tap that came from the phone. `editable`: it went into a text box; one that merely has the focus does not count |
| `feel` | `kind`: `snap`, `drop`, `edge` | Something can be felt |
| `file.accept` | `file` · `offset` 0 to 2^53 | The offer is accepted; sending starts at `offset` |
| `file.state` | `file` · `state`: `done`, `failed` · with `failed` also `code` | The file is finished |
| `pick` | `pick` 16 hex · `accept`: `image`, `any` · `multiple` bool | "From the phone" was pressed on the PC |
| `power.count` | `act`: `lock`, `sleep` · `left` seconds, 0 finished, -1 cancelled | Countdown |
| `result` | `rid` · `ok` bool · with `ok: false` also `code` · optional `data` object | Answer to every `rid` |

### Order

* `press` and `end` first bring the pointer to the total way they carry, then act. A lost motion packet cannot move a click.
* Motion of a finished gesture that arrives late (older `gesture`, or a `seq` not above the last one seen) is dropped. Gesture numbers are compared with
  16-bit wrap-around: *a* is newer than *b* when `(a - b) mod 65,536` is between 1 and 32,767.
* A `volume` whose `n` is below the last applied one is dropped.
* While the phone is not connected, gestures, keys and text are not queued. A late click is worse than none.

### Files

1. The phone offers one file at a time: `file.offer`. Its number stays the same for as long as it takes, also after a day.
2. `file.accept` names the first byte that is missing, or `file.state` says at once that it is `done` or why not.
3. The phone opens the channel `file` with that number, sends the chunks from `offset` on and `0x21` at the end. The digest covers the whole file,
   the part from last time included.
4. `file.state` comes on `control`. After `hash_mismatch` the PC has thrown its part away, and the next offer starts at 0.

A channel that ends without `0x21` is no failure: the part stays for three days. A text or a link goes the same way, at most 1 MB. It takes the
permission to control this PC, but no open lock: files are stored behind it, a text or a link waits until the user opens it.

### State

All fields come together every time. The phone finds the difference itself.

| Field | Values |
|---|---|
| `lock` | `open`, `locked`, `secure` (User Account Control or another secure desktop) |
| `front` | `normal`, `admin` (a window with higher rights is in front) |
| `control` | `on`, `off` (permission to control this PC) |
| `opendex` | `running`, `reconnecting` (OpenDeX is open and reconnecting to the phone), `off` |
| `phone` | optional: how OpenDeX and this phone stand: `ready`, `weak` (it does not answer), `lost`, `connecting`, `waiting_permission`, `other`, `none`. Missing while OpenDeX is closed |
| `helper` | optional: the phone's daemon: `ok`, `repairing`, `down`. Windows go on without it; notifications and media do not |
| `stuck` | optional: how many windows could not be brought back |
| `own_window` | bool: the pointer is over an OpenDeX window |
| `scroll_natural` | bool: the touchpad direction set in Windows |
| `app` | `ok`, `update`, `app_old`, `pc_old` |
| `bundled` | version code of the app shipped with this PC's OpenDeX, 0 if none |
| `can_sleep`, `wired` | bool |
| `os` | optional: `windows`, `macos`, `linux`. Without it the PC has Windows |
| `can` | optional list of what this PC offers: `windows` (the windows of other programs), `arrange` (giving one the phone's shape), `touch` (a finger on the picture), `feel`. Without the list: everything |
| `needs` | optional list of what somebody at the PC has to allow first: `input` (pointer and keyboard), `screen` |

`os`, `can` and `needs` came with macOS and Linux. An older app skips them (rule 3 of [Frames](#frames)), so `lock` got no new value: that one it would refuse.

### Records

#### Source

| Field | Meaning |
|---|---|
| `id` | `pc:main`, `phone:media`, `pc:app:<digest>`, `phone:app:<package>`, `phone:all` |
| `side` | `pc`, `phone` |
| `name` | up to 60 characters |
| `browser` | bool, optional: one row stands for every tab |
| `level` | 0 to 100, or `null` when unknown |
| `copy` | bool: the level belongs to the PC's copy of the sound only |
| `where` | `pc`, `phone`, `both`, optional: where the sound of this app of the phone comes out. Only when it can be changed |
| `playing` | bool |
| `video` | `null`, or `pos` and `len` (ms or `null`), `at` (PC time of `pos`, ms), `now` (PC time of this message, ms), `seekable`, `arrows`, `live` (bool), and `prev`, `next` (`true`, optional): the player can go to the track before or after |
| `order` | count; the largest started last |

#### Window

`id` (`w` and hex, or `screen` for the whole screen, always first), `title` up to 120 characters, `app` up to 60, `min` minimised, `protected` may show black, `resizable`,
`context`: `slides`, `browser`, `opendex`, `other`.

#### Devret entry

`id`, `package`, `name` up to 60 characters, `where`: `pc`, `phone`, `front` bool, `locked` bool (the app lock waits for the user), `icon` picture slot.

**Picture slots:** `win:<window id>` for a window card, `icon:<package>` or `icon:<window id>` for an icon.

### Key names

`enter`, `backspace`, `delete`, `tab`, `escape`, `space`, `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`, `insert`, `printscreen`, `win`, `f1` to `f12`,
`media_play`. With at least one entry in `mods` also a single letter `a` to `z` or digit `0` to `9`.

The PC leaves out `ctrl`+`alt`+`delete` and `win`+`l`: Windows does not take them from a program. `win` is the key with the system's own sign: Windows,
Command or Super. What a `swipe`, the `switcher` and a `strip` button press is the system's own (`opendex_remote/habits.py`).

## Pairing by QR code

For a phone without adb. The code never travels.

1. The QR code holds `opendex://pair?d=` and base64url JSON: `v` 1, `pc`, `name`, `endpoint`, `addrs` (up to 4), `code` (32 hex).
2. The phone connects over iroh and sends `hello` with `ch: pair`. `code_proof` is the HMAC of `pair|<phone endpoint>|<PC endpoint>`.
3. The phone shows four digits, and the PC only asks for them: the first 4 bytes of the HMAC of `check|<phone endpoint>|<PC endpoint>`, read as u32, modulo 10,000, with leading zeros.
4. The person at the PC types them, with three tries. So a stranger who has photographed the code cannot be accepted by mistake: only that phone would show the right ones. The PC answers with a `result` without `rid`, whose `data` is that of [`pair.begin`](#the-backends-questions). The line is already encrypted.
5. Refused, too late or used a second time: `refused` with `pair_closed`. A wrong proof cancels the code at once.

The key of both HMACs is the 16 raw bytes of `code`. A code lives 120 seconds, and only the newest one is valid.

## Two fingers over an OpenDeX window

On the desktop a scroll is a mouse wheel and a zoom is the wheel with Ctrl. An Android app answers a wheel with steps of its own and cannot be
zoomed by it, so over the picture of an app the PC lays real fingers on the app instead. The phone sends the same messages in both cases.

* The page tells the backend where the mouse pointer is (`aim` on `/ws/input`), the backend tells the control process that there is an aim (`/ws/pad`).
* Whose a gesture is, is settled with its first packet. A scroll is a finger that is drawn along and let go, so the app glides by itself; a pinch is two fingers around the pointer.
* A `motion` of mode scroll without a way (a finger was laid down) ends that glide and touches nothing.
* `swipe` with four fingers down turns the window into a small one on top of all others; up brings it back, and makes one on the desktop as large as it.

## adb through the app

The phone's windows on the PC come over adb. So that they are encrypted on a wireless line too, the app carries adb's bytes.

1. The backend asks with `tunnel` (`android_id`, or `phone` for one that was paired by QR code and never seen over adb, `on`, `port`: where adbd listens on the phone). The PC then listens on one of `127.0.0.1:28130-28132`.
2. The app hears of it: from the PC's adb shell, which starts its `TunnelService`, or with the message `tunnel` (`port`, `addrs`) on `control`: at once, or as soon as it comes.
3. The app opens a connection beside the one of the touchpad, says `hello` with `ch: adb`, gets `ready` and waits. Only on iroh; `refused` with `cut` when nobody asked, and with `opendex_off` when OpenDeX was closed without a farewell: then the app takes its notice about the session away.
4. When adb connects to the PC's port, its bytes go to the phone in `tunnel` frames. With the first one the app connects to its own
   `127.0.0.1:<port>`, and opens the next waiting connection. Either end that closes ends the other.

On the connection that waits the app sends a `beat` every 2 seconds. After 7 seconds without one the PC ends that phone's connections, so that adb hears of it.
Without a waiting connection the PC closes adb's at once. adb still proves its own key to adbd. After three minutes without the PC the app stops.

## The backend's questions

On the channel `host` OpenDeX's backend asks the remote control process. Both run on the same PC and are always of the same version, so this part
may change freely and is not in the examples. After `ready`, which has no fields here, every message has a `rid` and gets one `result`.

| Name | Fields | `data` of the answer |
|---|---|---|
| `status` | — | `pc`, `version`, `proto`, `proto_min`, `phones` ([below](#a-phone-in-status)), `pairing`: `model` of a phone that has read the QR code and `known` (it is paired already), otherwise `null`. Never the four digits |
| `watch` | — | The same. From then on a `status` with these fields follows every change |
| `pair.begin` | `android_id` 1 to 64 characters · `name` up to 60 | `pc`, `name`, `link_key`, `endpoint`, `addrs`, `mac`, `broadcast`: what the phone has to store. No other answer holds a key |
| `pair.finish` | `android_id` · `phone` · `endpoint` 64 hex or empty · `model` up to 60 · `control` bool | On the same connection, within 60 seconds; otherwise `pair_closed` |
| `pair.qr` | — | `url` for the picture and `seconds`, how long it is valid. A code that is still open ends here. Without a network `no_network` |
| `pair.qr_answer` | `accept` bool · `number` 4 digits, with `accept` | `tries`: `null` when the number was right and the phone is paired, otherwise how many are left; at 0 the code ends. `false` ends the code too. When no phone is waiting any more, `accept` gets `pair_closed` |
| `unpair` | `phone` | After the last one the process ends |
| `permission` | `phone` · `on` bool | |
| `known` | `phone` · `android_id` | Which phone a pairing by QR code belongs to, once its app has answered over adb. Replaces an older pairing of the same phone; ignored when `android_id` is already known |
| `cut` | `phone` · `reason`: `cut`, `replaced` | |
| `near` | `android_id` · `addrs`: up to 8 IPv4 addresses, empty when the phone is gone | Where to [knock](#lines-and-channels). Ends with this connection |
| `want` | `android_id` · `on` bool · `addrs` as in `near` | OpenDeX waits for this phone: its app is called, also from the background. Ends with this connection |
| `pick` | `android_id` · `accept`: `image`, `any` · `multiple` bool | `pick`, the number of the request, `pc`, and `told`: whether the phone was connected and has got it. Otherwise OpenDeX opens the app's `PickActivity` over adb, with the number |

After a `pick` the same connection gets one `pick.result`: `pick` and `paths`, the files on this PC in the order in which they were chosen. `paths` is
empty when the user chose nothing, or when they had not arrived after 2 minutes; what comes later is an ordinary file.

A `phone` that is not paired is `unknown_phone`, a pairing that cannot be stored is `write_failed`.

### A phone in status

`phone`, `android_id`, `name`, `model`, `control` bool, `connected` bool, `moved` bool (its pointer has moved since it connected), and while it is connected `line`,
`app` (version code) and `proto`, otherwise `null`.

## Error names

The same name in every language; only a screen turns it into a sentence.

| Where it is born | Names |
|---|---|
| Frames and fields | `bad_frame`, `bad_message` |
| Handshake | `bad_proof`, `unknown_phone`, `proto_app_old`, `proto_pc_old`, `busy`, `pair_closed` |
| Permission and lock | `permission_off`, `pc_locked`, `admin_window` |
| Connection | `pc_asleep`, `pc_off`, `other_network`, `no_network`, `no_answer`, `firewall`, `cut`, `updating`, `lost`, `timeout` |
| OpenDeX and its windows | `opendex_off`, `other_phone`, `handoff_failed`, `no_window`, `phone_reconnecting`, `app_locked`, `need_adb` |
| Sound and video players | `source_gone`, `seek_failed`, `route_failed` |
| Picture | `window_gone`, `window_minimized`, `view_failed`, `view_replaced`, `no_encoder`, `no_decoder` |
| Files | `no_space`, `write_failed`, `too_big`, `hash_mismatch`, `source_lost` |
| Pad | `gesture_taken` |

## Constants

The names are those of the `constants` block in [`phone_app_vectors.json`](phone_app_vectors.json). Every implementation is tested against it.

| Name | Value | Meaning |
|---|---|---|
| `proto`, `proto_min` | 1, 1 | Version, oldest version understood |
| `tcp_ports` | 28120, 28121, 28122 | Tried in this order |
| `udp_port` | 28120 | iroh on the PC |
| `phone_udp_ports` | 28120, 28121, 28122 | iroh on the phone, the first free one; another port when all are taken. One endpoint for everything: the PC's iroh knows a phone by its id, and with a second endpoint of the same id its calls reach the one that does not listen |
| `alpn` | `opendex-phone` | iroh application name; the PC's call to an app that shall come adds `/wanted` |
| `service` | `_opendex-phone._udp` | Announcement on the local network |
| `json` | 65,536 | Bytes of a JSON body |
| `greeting_json` | 2,048 | The same before the handshake is over |
| `video` | 4,194,304 | Bytes of a video frame body |
| `image` | 262,144 | Bytes of a picture body |
| `file` | 131,072 | Bytes of a file chunk |
| `greeting_ms` | 3,000 | Handshake |
| `reply_ms`, `slow_reply_ms` | 5,000, 12,000 | Waiting for a `result` |
| `ping_ms` | 1,000 | While the app is in front |
| `silence_ms` | 3,000 | No byte for this long: the line is lost |
| `beat_ms`, `beat_lost_ms` | 100, 300 | Heartbeat; a held button is released after the second |
| `volume_per_s` | 20 | Volume messages per second |

## Never in a log

Typed text, notification text, the clipboard, window titles, file names, keys, proofs, codes and network addresses. A log line may hold an error name, a length, a counter,
a duration, a version and the phone's model.
