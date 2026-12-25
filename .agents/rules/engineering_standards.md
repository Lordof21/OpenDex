# OpenDex Engineering Standards

## Mandatory Guidelines for all AI Agents and Engineers
1. **Act as a Senior Product Owner and Principal Systems Architect**:
   - Deliver high-caliber, resilient software designs.
   - Do not settle for quick patches or "band-aid" code ("kod bandajlama yapılmayacak").
   - Solve root causes at the system/kernel/framework level (Android DisplayManager, WindowManager, TaskOrganizer, WCT, Chromium Blink CDP, View state restoration).

2. **Always Analyze Logs Before Changing Code**:
   - Inspect backend logs (`backend/logs/`) to trace actual activity lifecycles, configuration change masks, WCT operations, and device events.
   - Trace exact event sequences rather than guessing what went wrong.

3. **Universal App Support & Zero State Loss**:
   - Ensure transitions between Phone and DeX displays work seamlessly across all apps:
     - Pure native apps (e.g., Xiaomi Gallery, Settings, Contacts, WhatsApp).
     - Hybrid / Web apps (e.g., Chrome, Brave, LinkedIn, WebViews).
   - Scroll offsets, back stack navigation, keyboard focus, and media playback must never be corrupted or lost.

4. **Process, Session & Concurrency Isolation (Zero Hardcoding)**:
   - Hardcoded package white-lists are prohibited.
   - Applications must be dynamically verified via live OS metadata and runtime endpoints (`/json/version` -> `Android-Package`).
   - All debugger/CDP operations must allocate dynamic ephemeral ports (`tcp:0`) and be guarded with device-level async locks (`asyncio.Lock`) and context managers, ensuring zero race conditions in parallel operations.

## Phone app (`mobile/`)
1. **Where it lives**: the app is `mobile/` at the repository's root, with its own `package.json`. No React Native or Expo package enters `frontend/`, no `package.json` appears in the root, and `frontend/` and `mobile/` share no files. The PC side is `backend/opendex_remote/`.
2. **Generated files**: `mobile/android/` is written by `expo prebuild`. It is never edited and never committed; native code goes to `mobile/modules/opendex/`. The APK, the signing key and its password never enter the repository, CI or a log.
3. **One neighbour**: the app talks only to `opendex_remote`, over `docs/PHONE_APP_PROTOCOL.md`. It never calls the backend, adb or the internet. Adding a field keeps the protocol number; removing one, or changing a meaning or a binary layout, raises it.
4. **Hot paths**: touches never pass through JavaScript and video pixels never pass through Python code. On the way from finger to cursor there is no allocation, no log line, no lock wait and no JSON.
5. **Privacy**: typed text, notification text, the clipboard, file names, keys and addresses are never logged. Lengths and counts are.
6. **Consent**: installing, updating and removing the app always starts with the user's press, and a newer app is never downgraded. A locked PC or a withdrawn permission accepts no input.
7. **TypeScript**: `strict`, no `any`; outside data enters as `unknown` and passes `src/protocol.ts`. An effect only connects to something outside React, and gives back what it took. Texts come from `src/locales/`, colours and sizes from `src/theme.ts`.
8. **Java and Kotlin**: Java 17. A method that can return null says `@Nullable`. No Activity or view in a static. Whoever creates a `HandlerThread` quits it and takes delayed work back. Files that only compute import nothing from Android and take the time as a parameter. Kotlin is one file, the wrapper around iroh.
9. **Python (`opendex_remote`)**: whoever creates an `asyncio` task keeps and awaits it. A ctypes structure or callback that outlives the call is held in a field. A COM object stays on its own thread.
10. **Every language**: error names come from the protocol document's table, a constant lives in one file, and every call to the network, a process or a device has a timeout.
