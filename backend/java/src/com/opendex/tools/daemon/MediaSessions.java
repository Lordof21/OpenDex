package com.opendex.tools.daemon;

import android.content.ComponentName;
import android.content.Context;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import com.opendex.tools.Binders;
import com.opendex.tools.Json;
import com.opendex.tools.Log;

import org.json.JSONArray;
import org.json.JSONObject;
import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.*;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** The phone's media sessions: snapshots, realtime callbacks and playback commands. */
public final class MediaSessions {

    private MediaSessions() {}

    /**
     * Global media key — reaches whichever app Android currently routes media buttons to, NOT a chosen one. So it is
     * only a fallback for commands that named no package (see executeMediaCommand). PLAY (126) / PAUSE (127) are
     * absolute; PLAY_PAUSE (85) is a toggle and would pause music that is already playing when asked to "play".
     */
    public static boolean tryKeyEventFallback(String action) {
        int keyCode = 0;
        switch (action.toLowerCase()) {
            case "play": keyCode = 126; break;
            case "pause": keyCode = 127; break;
            case "toggle": case "play_pause": keyCode = 85; break;
            case "next": keyCode = 87; break;
            case "prev": case "previous": keyCode = 88; break;
            default: return false;
        }
        final int code = keyCode;
        scheduler.execute(() -> execCommand("input keyevent " + code));
        return true;
    }

    public static final java.util.concurrent.atomic.AtomicLong mediaSeq = new java.util.concurrent.atomic.AtomicLong(0);

    public static final long[] ART_SETTLE_DELAYS_MS = {250, 700, 1500, 3000};

    /**
     * After a metadata change whose cover isn't ready yet, retry on a short ladder and broadcast the moment the cover
     * appears (instead of waiting for the 1.2 s poller). A step is a no-op once the cover is known or the track changed
     * (the newer metadata callback owns its own ladder).
     */
    public static void scheduleArtSettle(final String pkg, MediaMetadata metadata) {
        if (pkg == null || metadata == null) return;
        final String trackKey = trackKeyOf(metadata, pkg);
        for (long delay : ART_SETTLE_DELAYS_MS) {
            scheduler.schedule(() -> {
                try {
                    CachedArt cached = artCache.get(pkg);
                    if (cached != null && trackKey.equals(cached.trackKey) && cached.base64OrUri != null && !cached.base64OrUri.isEmpty()) {
                        return; // already announced
                    }
                    MediaController mc = activeMediaControllers.get(pkg);
                    MediaMetadata current = mc != null ? mc.getMetadata() : null;
                    if (current == null || !trackKey.equals(trackKeyOf(current, pkg))) return; // track changed
                    if (!getOrExtractArtwork(current, pkg, trackKey, false).isEmpty()) {
                        Log.info("RealtimeMedia", "🖼️ [ART:SETTLED] " + pkg + " cover arrived after " + delay + "ms");
                        triggerInstantMediaBroadcast();
                    }
                } catch (Throwable ignored) {}
            }, delay, TimeUnit.MILLISECONDS);
        }
    }

    /** Resolves an ISessionController from a raw MediaSessionManager session
     * token — the token is already an IBinder on modern Android, or exposes
     * one via a getBinder() accessor on older/OEM builds. Shared by
     * getActiveSessionController and getMediaJson (previously duplicated
     * verbatim in both). */
    public static Object resolveSessionController(Object token, Method asInterface) throws Throwable {
        if (token instanceof IBinder) {
            return asInterface.invoke(null, token);
        }
        Object binder = invokeReturn(token, "getBinder", new Class[0]);
        if (binder instanceof IBinder) return asInterface.invoke(null, binder);
        return (binder != null) ? binder : token;
    }

    // ── Realtime Push MediaSession Listeners ─────────────────────────────────
    public static HandlerThread mediaListenerThread = null;
    public static Handler mediaListenerHandler = null;
    public static final Map<String, MediaController.Callback> activeMediaCallbacks = new ConcurrentHashMap<>();
    public static final Map<String, MediaController> activeMediaControllers = new ConcurrentHashMap<>();
    public static Object sessionsChangedListener = null;

    public static synchronized void initRealtimeMediaListeners() {
        if (mediaListenerThread != null && mediaListenerThread.isAlive()) return;
        try {
            Context ctx = getSystemContext();
            if (ctx == null) {
                Log.warn("RealtimeMedia", "getSystemContext() returned null; will rely on poller fallback");
                return;
            }

            mediaListenerThread = new HandlerThread("OpenDex-MediaEvents");
            mediaListenerThread.start();
            mediaListenerHandler = new Handler(mediaListenerThread.getLooper());

            MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
            if (msm != null) {
                MediaSessionManager.OnActiveSessionsChangedListener listener = new MediaSessionManager.OnActiveSessionsChangedListener() {
                    @Override
                    public void onActiveSessionsChanged(List<MediaController> controllers) {
                        Log.info("RealtimeMedia", "⚡ Active sessions changed, count=" + (controllers != null ? controllers.size() : 0));
                        syncMediaControllers(controllers);
                        triggerInstantMediaBroadcast();
                    }
                };
                sessionsChangedListener = listener;
                msm.addOnActiveSessionsChangedListener(listener, null, mediaListenerHandler);

                List<MediaController> active = msm.getActiveSessions(null);
                syncMediaControllers(active);
                Log.info("RealtimeMedia", "✅ Realtime MediaSessionManager listener registered!");
            }
        } catch (Throwable t) {
            Log.warn("RealtimeMedia", "MediaSessionManager listener init fallback: " + t.getMessage());
        }
    }

    /**
     * Idempotent: registers the realtime callback for this controller's package if it isn't bound yet. NEVER unbinds
     * anything else — safe to call per session from anywhere (getMediaJson's single-token path used to go through the
     * pruning sync below, so with two active sessions each call unbound the other one's callback).
     */
    public static void bindController(final MediaController controller) {
        if (controller == null || mediaListenerHandler == null) return;
        final String pkg = controller.getPackageName();
        if (pkg == null || pkg.isEmpty() || activeMediaCallbacks.containsKey(pkg)) return;

        MediaController.Callback cb = new MediaController.Callback() {
            @Override
            public void onPlaybackStateChanged(PlaybackState state) {
                Log.info("RealtimeMedia", "⚡ [PUSH:PLAY_STATE] " + pkg + " state=" + (state != null ? state.getState() : "null"));
                triggerInstantMediaBroadcast();
            }

            @Override
            public void onMetadataChanged(MediaMetadata metadata) {
                Log.info("RealtimeMedia", "⚡ [PUSH:TRACK_CHANGE] " + pkg + " track/meta changed!");
                triggerInstantMediaBroadcast();
                scheduleArtSettle(pkg, metadata); // title first, cover a moment later: retry until the cover arrives
            }

            @Override
            public void onSessionDestroyed() {
                Log.info("RealtimeMedia", "⚡ [PUSH:DESTROYED] " + pkg);
                activeMediaCallbacks.remove(pkg);
                activeMediaControllers.remove(pkg);
                triggerInstantMediaBroadcast();
            }
        };

        try {
            controller.registerCallback(cb, mediaListenerHandler);
            activeMediaCallbacks.put(pkg, cb);
            activeMediaControllers.put(pkg, controller);
            Log.info("RealtimeMedia", "Bound realtime MediaController.Callback to: " + pkg);
        } catch (Throwable t) {
            Log.warn("RealtimeMedia", "Failed to register callback for " + pkg + ": " + t.getMessage());
        }
    }

    /**
     * AUTHORITATIVE sync — only for the full active-session list (onActiveSessionsChanged / init): binds every listed
     * controller and unbinds the ones that are no longer in the list.
     */
    public static void syncMediaControllers(List<MediaController> controllers) {
        if (controllers == null || mediaListenerHandler == null) return;
        Set<String> currentPkgs = new HashSet<>();

        for (final MediaController controller : controllers) {
            if (controller == null) continue;
            final String pkg = controller.getPackageName();
            if (pkg == null || pkg.isEmpty()) continue;
            currentPkgs.add(pkg);
            bindController(controller);
        }

        // Cleanup controllers that are no longer active
        Iterator<Map.Entry<String, MediaController.Callback>> it = activeMediaCallbacks.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, MediaController.Callback> entry = it.next();
            if (!currentPkgs.contains(entry.getKey())) {
                try {
                    MediaController mc = activeMediaControllers.remove(entry.getKey());
                    if (mc != null) mc.unregisterCallback(entry.getValue());
                } catch (Throwable ignored) {}
                it.remove();
            }
        }
    }

    public static void ensureControllerCallbackForToken(Object token) {
        if (mediaListenerHandler == null || !(token instanceof MediaSession.Token)) return;
        try {
            Context ctx = getSystemContext();
            if (ctx == null) return;
            MediaController mc = new MediaController(ctx, (MediaSession.Token) token);
            bindController(mc); // bind only — never prune the other sessions' callbacks
        } catch (Throwable ignored) {}
    }

    public static void triggerInstantMediaBroadcast() {
        if (clients.isEmpty()) return;
        scheduler.execute(() -> {
            try {
                JSONObject mediaObj = getMediaJson(null, false);
                clients.broadcast(mediaObj.toString());
            } catch (Throwable ignored) {}
        });
    }

    /**
     * Every active media session token, or null when the list could not be read. Android 17 gave
     * ISessionManager.getSessions a third argument, a package FILTER: any name (the shell's own included) returns only that
     * package's sessions, so it must be null. Older releases only have the two-argument form.
     */
    public static List<?> activeSessionTokens() {
        Object sm = Binders.service("media_session", "android.media.session.ISessionManager$Stub");
        List<?> tokens = (List<?>) invokeReturn(sm, "getSessions", new Class[]{ComponentName.class, int.class, String.class}, null, 0, null);
        return tokens != null ? tokens : (List<?>) invokeReturn(sm, "getSessions", new Class[]{ComponentName.class, int.class}, null, 0);
    }

    public static Object getActiveSessionController(String targetPkg) {
        try {
            List<?> tokens = activeSessionTokens();
            if (tokens == null || tokens.isEmpty()) return null;

            Class<?> stubClass = Class.forName("android.media.session.ISessionController$Stub");
            Method asInterface = stubClass.getMethod("asInterface", IBinder.class);

            // A named package is a TARGET, never a hint: only that app's own session may be returned. This used to fall
            // back to "whichever session is active" when the named app had no session any more — so play/pause on the
            // card of an app that had just been closed (YouTube) silently toggled a different, still-running one
            // (YouTube Music). No session for the named package now means null; the caller reports it instead.
            // An exact match is searched over the WHOLE list (getSessions() orders by Android's session stack).
            Object fallback = null;
            Object anyActive = null;
            for (Object token : tokens) {
                Object controller = resolveSessionController(token, asInterface);
                if (controller == null) continue;

                String pkg = (String) invokeReturn(controller, "getPackageName", new Class[0]);
                if (targetPkg != null) {
                    if (targetPkg.equalsIgnoreCase(pkg)) return controller;
                    continue;
                }

                if (anyActive == null) {
                    PlaybackState state = (PlaybackState) invokeReturn(controller, "getPlaybackState", new Class[0]);
                    if (state != null && (state.getState() == PlaybackState.STATE_PLAYING || state.getState() == PlaybackState.STATE_PAUSED)) {
                        anyActive = controller;
                    }
                }
                if (fallback == null) fallback = controller;
            }
            if (targetPkg != null) return null;
            // No package requested at all: whichever session is actually active, else the first resolvable one.
            return anyActive != null ? anyActive : fallback;
        } catch (Throwable t) { return null; }
    }

    public static JSONObject getMediaJson(String targetPkg, boolean forceFullArt) {
        JSONObject res = new JSONObject();
        try {
            res.put("type", "media_update");
            // Ordering: `seq` grows per snapshot (an older event must never overwrite a newer one); `epoch` identifies this
            // daemon process so a restart (seq back to 1) is not mistaken for a stale event.
            res.put("seq", mediaSeq.incrementAndGet());
            res.put("epoch", START_TIME_MS);
            List<?> tokens = activeSessionTokens();
            // `active:false` WITHOUT an error is a promise: "the phone has no media session at all" — the frontend then
            // clears every card. A list that could not be read is an error, never that promise.
            if (tokens == null) return res.put("active", false).put("error", "sessions_unavailable");
            if (tokens.isEmpty()) return res.put("active", false);

            Class<?> stubClass = Class.forName("android.media.session.ISessionController$Stub");
            Method asInterface = stubClass.getMethod("asInterface", IBinder.class);

            Object primaryController = null;
            JSONArray sessionsArr = new JSONArray();

            for (Object token : tokens) {
                ensureControllerCallbackForToken(token);
                Object controller = resolveSessionController(token, asInterface);
                if (controller == null) continue;

                String pkg = (String) invokeReturn(controller, "getPackageName", new Class[0]);
                if (pkg == null || pkg.isEmpty()) continue;

                PlaybackState state = (PlaybackState) invokeReturn(controller, "getPlaybackState", new Class[0]);
                MediaMetadata meta = (MediaMetadata) invokeReturn(controller, "getMetadata", new Class[0]);

                long pos = (state != null) ? state.getPosition() : 0;
                float speed = (state != null) ? state.getPlaybackSpeed() : 0;
                int stateCode = (state != null) ? state.getState() : 0;
                String stateStr = "NONE";
                if (state != null) {
                    if (stateCode == PlaybackState.STATE_PLAYING && speed > 0) {
                        pos += (long) ((SystemClock.elapsedRealtime() - state.getLastPositionUpdateTime()) * speed);
                    }
                    switch (stateCode) {
                        case PlaybackState.STATE_PLAYING: stateStr = "PLAYING"; break;
                        case PlaybackState.STATE_PAUSED: stateStr = "PAUSED"; break;
                        case PlaybackState.STATE_STOPPED: stateStr = "STOPPED"; break;
                        case PlaybackState.STATE_BUFFERING: stateStr = "BUFFERING"; break;
                        default: stateStr = "STATE_" + stateCode; break;
                    }
                }

                String title = meta != null && meta.getText(MediaMetadata.METADATA_KEY_TITLE) != null ? meta.getText(MediaMetadata.METADATA_KEY_TITLE).toString() : "";
                String artist = meta != null && meta.getText(MediaMetadata.METADATA_KEY_ARTIST) != null ? meta.getText(MediaMetadata.METADATA_KEY_ARTIST).toString() : "";
                String album = meta != null && meta.getText(MediaMetadata.METADATA_KEY_ALBUM) != null ? meta.getText(MediaMetadata.METADATA_KEY_ALBUM).toString() : "";
                long duration = meta != null ? meta.getLong(MediaMetadata.METADATA_KEY_DURATION) : 0;

                String trackKey = trackKeyOf(meta, pkg);
                String artB64 = getOrExtractArtwork(meta, pkg, trackKey, forceFullArt);

                JSONObject sessionObj = new JSONObject()
                        .put("package", pkg)
                        .put("track_id", trackKey)
                        .put("title", title)
                        .put("artist", artist)
                        .put("album", album)
                        .put("album_art", artB64)
                        .put("art_ready", !artB64.isEmpty())
                        .put("state", stateStr)
                        .put("is_playing", stateCode == PlaybackState.STATE_PLAYING)
                        .put("position", Math.min(pos, duration > 0 ? duration : pos))
                        .put("duration", duration)
                        .put("speed", speed);
                // Without a state nobody knows; the reader then tries.
                if (state != null) {
                    long can = state.getActions();
                    sessionObj.put("can_seek", duration > 0 && (can & PlaybackState.ACTION_SEEK_TO) != 0)
                            .put("can_prev", (can & PlaybackState.ACTION_SKIP_TO_PREVIOUS) != 0)
                            .put("can_next", (can & PlaybackState.ACTION_SKIP_TO_NEXT) != 0);
                }

                sessionsArr.put(sessionObj);

                if (targetPkg != null && targetPkg.equalsIgnoreCase(pkg)) {
                    primaryController = controller;
                } else if (primaryController == null && (stateCode == PlaybackState.STATE_PLAYING || stateCode == PlaybackState.STATE_PAUSED)) {
                    primaryController = controller;
                }
            }

            if (sessionsArr.length() == 0) return res.put("active", false).put("error", "sessions_unreadable");

            JSONObject mainSession = null;
            if (primaryController != null) {
                String primaryPkg = (String) invokeReturn(primaryController, "getPackageName", new Class[0]);
                for (int i = 0; i < sessionsArr.length(); i++) {
                    JSONObject s = sessionsArr.getJSONObject(i);
                    if (s.optString("package", "").equalsIgnoreCase(primaryPkg)) {
                        mainSession = s;
                        break;
                    }
                }
            }
            if (mainSession == null) {
                mainSession = sessionsArr.getJSONObject(0);
            }

            res.put("active", true)
               .put("package", mainSession.optString("package", ""))
               .put("track_id", mainSession.optString("track_id", ""))
               .put("title", mainSession.optString("title", ""))
               .put("artist", mainSession.optString("artist", ""))
               .put("album", mainSession.optString("album", ""))
               .put("album_art", mainSession.optString("album_art", ""))
               .put("art_ready", mainSession.optBoolean("art_ready", false))
               .put("state", mainSession.optString("state", "NONE"))
               .put("is_playing", mainSession.optBoolean("is_playing", false))
               .put("position", mainSession.optLong("position", 0))
               .put("duration", mainSession.optLong("duration", 0))
               .put("speed", mainSession.optDouble("speed", 0.0))
               .put("sessions", sessionsArr);
            for (String can : new String[]{"can_seek", "can_prev", "can_next"}) {
                if (mainSession.has(can)) res.put(can, mainSession.getBoolean(can));
            }

            return res;
        } catch (Throwable t) {
            return Json.obj("type", "media_update", "active", false, "error", Json.reason(t));
        }
    }

    public static String mediaDiffKey(JSONObject media) {
        return media.optBoolean("active", false) + "|" +
               media.optString("package", "") + "|" +
               media.optString("track_id", "") + "|" +
               media.optString("title", "") + "|" +
               media.optString("artist", "") + "|" +
               media.optString("state", "") + "|" +
               media.optBoolean("is_playing", false) + "|" +
               media.optLong("duration", 0) + "|" +
               media.optBoolean("can_prev", false) + "|" +
               media.optBoolean("can_next", false) + "|" +
               media.optString("album_art", "").hashCode();
    }

    public static boolean invokeControllerAction(Object controller, String action, String pkg, long seekMs) {
        if (controller == null) return false;
        String[] callerPkgs = new String[]{
            (pkg != null && !pkg.isEmpty()) ? pkg : "com.android.shell",
            "com.android.shell",
            "android",
            "com.android.systemui"
        };
        if ("seek".equals(action)) {
            for (String caller : callerPkgs) {
                if (invokeVoid(controller, "seekTo", new Class[]{String.class, long.class}, caller, seekMs)) return true;
            }
            return invokeVoid(controller, "seekTo", new Class[]{long.class}, seekMs);
        } else {
            for (String caller : callerPkgs) {
                if (invokeVoid(controller, action, new Class[]{String.class}, caller)) return true;
            }
            return invokeVoid(controller, action, new Class[0]);
        }
    }

    /**
     * Daemon path: MediaSession first; the global media key only when no package was named — for a named package it
     * would land on whichever app holds media focus, i.e. act on the wrong app exactly when the named one is gone.
     */
    public static boolean executeMediaCommand(String action, String pkg, long targetMs) {
        return invokeMediaSession(action, pkg, targetMs) || (pkg == null && tryKeyEventFallback(action));
    }

    /** True when `pkg` currently owns a media session on the phone (exact package match, see getActiveSessionController). */
    public static boolean hasMediaSession(String pkg) {
        return pkg != null && getActiveSessionController(pkg) != null;
    }

    /** A failed command for a named package: "session_gone" when that app has no media session any more. */
    public static JSONObject withMediaFailure(JSONObject res, boolean ok, String pkg) throws Exception {
        if (!ok && pkg != null && !hasMediaSession(pkg)) res.put("error", "session_gone").put("package", pkg);
        return res;
    }

    /**
     * MediaSession path only — no key-event fallback. Also used by the MediaBridge CLI, whose caller
     * (media_control.py) owns the key-event tier itself; a fallback here would press the key twice and, in the
     * short-lived CLI process, run on the daemon's scheduler thread after main() returned.
     * False = no session to target, or the call failed.
     */
    public static boolean invokeMediaSession(String action, String pkg, long targetMs) {
        Object controller = getActiveSessionController(pkg);
        if (controller == null) return false;

        String act = action.toLowerCase();
        if ("prev".equals(act)) act = "previous"; // AIDL method is previous(), not prev()

        if ("toggle".equals(act) || "play_pause".equals(act)) {
            PlaybackState s = (PlaybackState) invokeReturn(controller, "getPlaybackState", new Class[0]);
            act = (s != null && s.getState() == PlaybackState.STATE_PLAYING) ? "pause" : "play";
        }

        return invokeControllerAction(controller, act, pkg, targetMs);
    }
}
