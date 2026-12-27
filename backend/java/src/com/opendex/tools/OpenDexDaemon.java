package com.opendex.tools;

import android.net.Credentials;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.PowerManager;
import org.json.JSONArray;
import org.json.JSONObject;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;
import com.opendex.tools.daemon.DaemonState;

/**
 * OpenDeX Persistent Event & Bridge Daemon.
 *
 * This class is the entry point: the socket, the clients and the periodic tick. Commands are dispatched by {@link CommandRouter};
 * what they do lives in the {@code daemon} package (media sessions, tasks, display, hardware).
 *
 * Runs on Android as UID 2000 (shell) via app_process, reached from the host
 * through `adb forward tcp:<port> localabstract:opendex_daemon`. Every
 * accepted peer's UID is verified via SO_PEERCRED before any data is read or
 * written — only the device's own shell/root can talk to it, unlike a plain
 * loopback TCP socket which any app with INTERNET could reach.
 *
 * Protocol contract is kept intentionally stable field-for-field since v1.1
 * (active_clients, stream_id, on, status as BatteryManager int, etc.) — the
 * Python backend's own test suite asserts against these exact names/types.
 * v1.2 only ADDS: push sources and reads that replace the backend's periodic
 * `dumpsys` / `logcat` / `ps` / app_process forks (notification listener,
 * thermal listener, logd reader, load probe, task/power queries — see the
 * capability list), each with the backend's shell path kept as its fallback.
 * Internally this build consolidates a long review chain: deadlock-free
 * shell exec, void-method-safe reflection, OEM-fragmentation-proof
 * battery/state/focus reads, and bandwidth-aware poller diffing — none of
 * which changed the wire protocol clients already depend on.
 */
public class OpenDexDaemon {

    private static final String DEFAULT_SOCKET_NAME = "opendex_daemon";
    static final String PROTOCOL_VERSION = "1.2"; // additive over 1.1 — see class javadoc
    /** md5 of the jar this process was started from, echoed in the greeting so the backend can tell a daemon still
     * running OLD bytecode after a jar update; null when the class path cannot be read. */
    private static String buildId;

    private static String jarMd5() {
        try {
            File jar = new File(System.getProperty("java.class.path", "").split(":")[0]);
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("MD5");
            try (java.io.FileInputStream in = new java.io.FileInputStream(jar)) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : md.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
            return hex.toString();
        } catch (Throwable t) {
            return null;
        }
    }
    private static final int TRUSTED_ROOT = 0, TRUSTED_SHELL = 2000;
    private static final long IDLE_TIMEOUT_MS = 5 * 60 * 1000;
    /** Per-app audio policies outlive a control client only this long: a brief reconnect (transport switch, backend
     * restart) keeps the captures, a real disconnect (cable pulled, backend gone) hands every app back to the phone
     * instead of leaving "pc"-routed apps silent until the idle timeout. */
    private static final long AUDIO_RELEASE_GRACE_MS = 3000;
    private static volatile long lastClientDisconnectedTime = System.currentTimeMillis();
    static final List<ClientConnection> activeClients = new CopyOnWriteArrayList<>();
    private static final Pattern ID_PREFIX_PATTERN = Pattern.compile("^#(\\S+)\\s+");

    /**
     * Read-only commands that take tens to hundreds of milliseconds (a logd seek, the notification list, a service
     * dump, a /proc walk). They run on this pool so they never hold up the connection's other commands; the reply
     * carries its req_id, so answering out of order is part of the protocol.
     */
    private static final ExecutorService rpcPool = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "OpenDex-Rpc");
        t.setDaemon(true);
        return t;
    });
    private static final Set<String> POOLED_COMMANDS = new HashSet<>(Arrays.asList(
            "notifications_list", "notif_invoke", "event_log", "load_sample", "proc_scan", "dump", "thermal_get",
            "companion_state", "companion_call", "companion_ime"));

    /**
     * Secret the backend started this daemon with (OPENDEX_DAEMON_TOKEN). Present: every client must pass the
     * challenge-response (DaemonAuth) before ANY command is read, and {@code shell} is offered. Absent (an older
     * backend, or started by hand): the socket is open as it always was, and nothing that runs a command is offered.
     */
    private static final String AUTH_TOKEN = readToken();
    private static final int AUTH_TIMEOUT_MS = 5000;
    private static final ShellService SHELL = new ShellService(6, 24);
    /** The file manager's control plane (fs_*): own small pool, offered — like shell — only to authenticated clients. */
    private static final FsService FS = new FsService(FsPolicy.android(), java.nio.file.Paths.get("/storage"), java.nio.file.Paths.get("/data/local/tmp"), 3, 16);

    private static String readToken() {
        String t = System.getenv("OPENDEX_DAEMON_TOKEN");
        return t == null || t.trim().isEmpty() ? null : t.trim();
    }

    private static final List<String> CAPABILITIES = Arrays.asList(
            "ping", "proc_probe", "media_get", "media_action", "media_seek", "get_focus",
            "set_density", "set_task_density", "set_task_windowing", "get_task_geometry", "move_task", "move_task_to_display", "move_task_wct", "restart_task_activity", "task_density_info", "volumes_get", "volume_set",
            "states_get", "state_set", "battery_get", "battery_health", "display_power", "status",
            "audio_route", "audio_stop", "audio_list", "audio_playout", "audio_probe",
            // the phone's "multi audio focus" (several apps playing at once): read from the audio dump, set through the service
            "audio_multi_focus",
            "task_events", "tasks_list", "display_events",
            "clipboard", "clip_events",
            "bluetooth", "bt_list", "bt_connect", "bt_disconnect", "bt_forget", "wifi_connect_saved", "wifi_disconnect", "quit", "exit",
            // 1.2 — what the backend used to fork `dumpsys` / `logcat` / `ps` / app_process for
            "notification_events", "notifications_list", "notif_invoke", "thermal_events", "thermal_get", "event_log",
            "load_sample", "proc_scan", "find_task", "task_info", "top_activities", "power_get", "dump",
            // the phone's screen timeout starts again, without a setting: windows open on a phone that is not charging
            "keep_awake",
            // what an app says it is showing (AssistContent): YouTube's video id + second, for putting it back after a move
            "assist_content",
            // the phone panel's density/size over Binder (PhoneDisplay); DisplayEvents pushes display-0 changes
            "display_get",
            // set_task_windowing takes l,t,r,b: mode and placement in one transaction
            "set_task_windowing_bounds",
            // a task raised / lowered by id (no activity start: works for tasks whose top activity is not exported)
            "task_reorder",
            // a task moved onto a display and lowered in the same call (never shows there)
            "park_task",
            // restores a HyperOS mini-floating task back to normal freeform mode
            "restore_mini_task",
            // a NEW freeform task at its box on a display (HyperOS's `am start` cannot pass launch bounds)
            "start_freeform",
            // which apps stand behind the phone's own app lock (HyperOS)
            "app_lock_get",
            // a background task opened fullscreen through a real transition: drops the freeform scale it was drawn with
            "open_task",
            // OpenDeX's own phone app: how it is installed, its door, its keyboard
            "companion_state", "companion_call", "companion_ime", "companion_awake"
    );

    // =========================================================================
    // 3. Connection Handling
    // =========================================================================

    /** Nobody can control the phone any more: hand app audio and the user's keyboard back to it soon, and light a panel we blanked. */
    private static void onLastClientGone() {
        try {
            scheduler.schedule(() -> {
                if (!activeClients.isEmpty()) return;
                AudioRouter.stopAll();
                Companion.releaseIme();
            }, AUDIO_RELEASE_GRACE_MS, TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException ignored) {
            // shutting down — the shutdown hook releases the policies
        }
        scheduleScreenRestore();
    }

    static {
        DaemonState.clients = new DaemonState.Clients() {
            public boolean isEmpty() {
                return activeClients.isEmpty();
            }

            public void broadcast(String msg) {
                OpenDexDaemon.broadcast(msg);
            }
        };
    }

    static void broadcast(String msg) {
        for (ClientConnection conn : activeClients) conn.enqueue(msg);
    }
    private static void broadcast(JSONObject json) {
        broadcast(json.toString());
    }

    /** Pushed events from the daemon's listeners (TaskEvents, DisplayEvents, …). */
    static void broadcastEvent(JSONObject json) {
        broadcast(json.toString());
    }

    // The last value of each pushed read: an unchanged one is not sent again.
    private static final Object DIFF_LOCK = new Object();
    private static String lastVols = "", lastBat = "", lastStates = "";

    /** Is a PC connected? (ChangeWatch looks only while one is.) */
    static boolean hasClients() {
        return !activeClients.isEmpty();
    }

    static void pushVolumesIfChanged() {
        if (activeClients.isEmpty()) return;
        String vols = getVolumesJson().toString();
        synchronized (DIFF_LOCK) {
            if (vols.equals(lastVols)) return;
            lastVols = vols;
        }
        broadcast(vols);
    }

    static void pushBatteryIfChanged() {
        if (activeClients.isEmpty()) return;
        String bat = Battery.updateJson().toString();
        synchronized (DIFF_LOCK) {
            if (bat.equals(lastBat)) return;
            lastBat = bat;
        }
        broadcast(bat);
    }

    static void pushStatesIfChanged() {
        if (activeClients.isEmpty() || System.currentTimeMillis() < statesRetryAtMs) return;
        String states = getHardwareStatesJson().toString();
        synchronized (DIFF_LOCK) {
            if (states.equals(lastStates)) return;
            lastStates = states;
        }
        broadcast(states);
    }

    private static final Object FOCUS_LOCK = new Object();
    private static String lastFocusSent = "";   // guarded by FOCUS_LOCK

    /** focus_update, only when it changed — shared by the poller (safety net) and TaskEvents (push). */
    static void broadcastFocusIfChanged() {
        String focus = getFocusedWindowJson().toString();
        synchronized (FOCUS_LOCK) {
            if (focus.equals(lastFocusSent)) return;
            lastFocusSent = focus;
        }
        broadcast(focus);
    }

    static final class ClientConnection {
        private static final int MAX_QUEUED_EVENTS = 64;
        /** A client that stops reading must not make us hold unbounded replies. */
        private static final long MAX_QUEUED_RESPONSE_BYTES = 32L * 1024 * 1024;

        private final LocalSocket socket;
        private final PrintWriter writer;
        /** Pushed events (media, focus, battery…): lossy by design — a slow client gets the newest, not a backlog. */
        private final ArrayDeque<String> events = new ArrayDeque<>();
        /** Replies to the client's own requests: NEVER dropped. A lost reply reads as a dead daemon to its caller. */
        private final ArrayDeque<String> responses = new ArrayDeque<>();
        private long queuedResponseBytes = 0;
        private final Thread writerThread;
        private volatile boolean closed = false;

        ClientConnection(LocalSocket socket, PrintWriter writer) {
            this.socket = socket;
            this.writer = writer;
            this.writerThread = new Thread(this::writeLoop, "OpenDex-Writer");
            this.writerThread.setDaemon(true);
            this.writerThread.start();
        }

        /** A pushed event (lossy: the oldest queued event goes first when the client lags). */
        void enqueue(String json) {
            synchronized (this) {
                if (closed) return;
                if (events.size() >= MAX_QUEUED_EVENTS) events.pollFirst();
                events.addLast(json);
                notifyAll();
            }
        }

        /** The reply to one of this client's requests (kept in order, sent before any pending event). */
        void enqueueResponse(String json) {
            boolean overflow;
            synchronized (this) {
                if (closed) return;
                responses.addLast(json);
                queuedResponseBytes += json.length();
                overflow = queuedResponseBytes > MAX_QUEUED_RESPONSE_BYTES;
                notifyAll();
            }
            if (overflow) {
                Log.warn("Conn", "Client is not reading its replies; dropping the connection");
                close();
            }
        }

        private synchronized String take() throws InterruptedException {
            while (!closed && responses.isEmpty() && events.isEmpty()) wait();
            if (closed) throw new InterruptedException();
            if (!responses.isEmpty()) {
                String r = responses.pollFirst();
                queuedResponseBytes -= r.length();
                return r;
            }
            return events.pollFirst();
        }

        private void writeLoop() {
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    writer.println(take());
                    writer.flush();
                    if (writer.checkError()) break; // PrintWriter swallows IOExceptions — this is the only signal
                }
            } catch (InterruptedException ignored) {
            } catch (Throwable t) { Log.warn("Conn", "Writer died: " + t.getMessage()); }
            finally { close(); }
        }

        void close() {
            if (closed) return;
            synchronized (this) {
                closed = true;
                notifyAll();
            }
            writerThread.interrupt();
            try { writer.close(); } catch (Throwable ignored) {}
            try { socket.close(); } catch (Throwable ignored) {}
            activeClients.remove(this);
            if (activeClients.isEmpty()) {
                lastClientDisconnectedTime = System.currentTimeMillis();
                onLastClientGone();
            }
        }
    }

    // =========================================================================
    // 7. Main Server Loop
    // =========================================================================

    /** What this daemon offers: the base set, plus — only when a token protects the socket — authentication and shell. */
    private static List<String> capabilities() {
        List<String> caps = new ArrayList<>(CAPABILITIES);
        // Only what registered: the PC thins its own questions for it, so it must not be promised on a phone that refused.
        if (ChangeWatch.packagesCovered) caps.add("package_events");
        if (AUTH_TOKEN != null) {
            caps.add("auth");
            caps.add("shell");
            caps.add("fs");
        }
        return caps;
    }

    /**
     * The mutual challenge–response (DaemonAuth.serve, tested on a plain JVM) on this socket.
     *
     * @return the proof of this daemon's own key for the greeting, or null when the client did not pass
     */
    private static String authenticate(final LocalSocket client, BufferedReader in, PrintWriter out) {
        String proof = DaemonAuth.serve(AUTH_TOKEN, in, out, new DaemonAuth.Deadline() {
            @Override
            public void set(int millis) throws IOException {
                client.setSoTimeout(millis);
            }
        }, new DaemonAuth.Frames() {
            @Override
            public String challenge(String serverNonce) {
                return Json.obj("type", "auth_required", "nonce", serverNonce).toString();
            }

            @Override
            public String failure() {
                return Json.obj("type", "auth_failed").toString();
            }
        }, AUTH_TIMEOUT_MS, 300);
        if (proof == null) Log.warn("Daemon", "A client did not pass authentication; connection dropped");
        return proof;
    }

    public static void main(String[] args) {
        String socketName = (args.length > 0 && !args[0].trim().isEmpty()) ? args[0].trim() : DEFAULT_SOCKET_NAME;
        buildId = jarMd5();
        Log.info("Daemon", "v" + PROTOCOL_VERSION + " (build " + buildId + ") starting on localabstract:" + socketName
                + (AUTH_TOKEN == null ? " (no token: socket unauthenticated, shell disabled)" : " (token set: clients authenticate, shell enabled)"));

        // The runtime's default handler kills the WHOLE process on any thread's uncaught exception — one bad client
        // thread would take every capture, listener and client with it. Only the main (accept) thread is fatal.
        Thread.setDefaultUncaughtExceptionHandler((thread, e) -> {
            Log.error("Daemon", "Thread '" + thread.getName() + "' died: " + e);
            if ("main".equals(thread.getName())) {
                restoreScreenIfOurs("fatal");
                System.exit(1);
            }
        });
        restoreScreenLeftBlankedByPreviousRun();

        Battery.init();
        initRealtimeMediaListeners();
        AudioStreamServer.startAcceptLoop();
        TaskEvents.start(scheduler);
        DisplayEvents.start();
        ThermalEvents.start(scheduler);
        LockEvents.start(scheduler);
        NotificationEvents.start(scheduler);
        AppAwake.start();

        ChangeWatch.start();   // package changes are pushed; this tick keeps everything else (measured: ~0.2 % of one core)

        scheduler.scheduleAtFixedRate(new Runnable() {
            String lastMediaKey = "";
            int tick = 0;

            @Override
            public void run() {
                try {
                    if (activeClients.isEmpty()) {
                        if (lastClientDisconnectedTime > 0 && (System.currentTimeMillis() - lastClientDisconnectedTime > IDLE_TIMEOUT_MS)) {
                            Log.info("Daemon", "Idle timeout. Clean exit.");
                            restoreScreenIfOurs("idle exit");
                            System.exit(0);
                        }
                        return;
                    }

                    // Diff key excludes "position" (ticks every second while playing);
                    // includes "state" so PAUSED<->STOPPED<->BUFFERING transitions are
                    // never silently swallowed by the is_playing boolean alone.
                    JSONObject mediaObj = getMediaJson(null, false);
                    String mediaKey = mediaDiffKey(mediaObj);
                    if (!mediaKey.equals(lastMediaKey)) { lastMediaKey = mediaKey; broadcast(mediaObj.toString()); }

                    tick++;

                    // Push mode (TaskStackListener): focus and tasks arrive as events; this poll is only a slow
                    // safety net (every 5th tick ≈ 6 s). Without the listener it stays primary, as before.
                    if (!TaskEvents.isRegistered() || tick % 5 == 0) broadcastFocusIfChanged();
                    TaskEvents.pollIfUnregistered();

                    pushVolumesIfChanged();
                    if (tick % 4 == 0) {
                        pushBatteryIfChanged();
                        pushStatesIfChanged();
                    }
                } catch (Throwable ignored) {}
            }
        }, 1200, 1200, TimeUnit.MILLISECONDS);

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            Log.info("Daemon", "Shutdown hook triggered, closing sockets...");
            // First, while everything still works: a blanked panel must not outlive us, and policies left registered
            // would keep "pc"-routed apps silent on the phone.
            restoreScreenIfOurs("shutdown");
            AudioRouter.stopAll();
            TaskEvents.stop();
            NotificationEvents.stop();
            for (ClientConnection c : activeClients) c.close();
            scheduler.shutdownNow();
            if (mediaListenerThread != null) {
                try { mediaListenerThread.quitSafely(); } catch (Throwable ignored) {}
            }
        }));

        try (LocalServerSocket server = new LocalServerSocket(socketName)) {
            AcceptLoop.run("Daemon", server::accept, client -> {
                Credentials creds = client.getPeerCredentials();
                if (creds.getUid() != TRUSTED_ROOT && creds.getUid() != TRUSTED_SHELL) {
                    Log.warn("Daemon", "Rejected untrusted UID: " + creds.getUid());
                    client.close();
                    return;
                }

                new Thread(() -> {
                    ClientConnection conn = null;
                    // The commands that keep their order (everything not pooled / shell / fs) run here, one at a time —
                    // NOT on this reader thread: a command stuck in a binder call (display_get while a virtual display
                    // is torn down) used to stop the reader, so the shell commands behind it were never even read and
                    // the backend sent everything through adb. The reader now only reads and dispatches; ping is
                    // answered on the spot, so "is the daemon alive?" has a true answer.
                    final ExecutorService ordered = Executors.newSingleThreadExecutor(r -> {
                        Thread t = new Thread(r, "OpenDex-Cmd");
                        t.setDaemon(true);
                        return t;
                    });
                    try {
                        BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8));
                        PrintWriter out = new PrintWriter(new OutputStreamWriter(client.getOutputStream(), StandardCharsets.UTF_8), false);
                        // Before ANYTHING else — before the client counts as a control client, before it is greeted or
                        // read: with a token configured, only a client that answers the challenge gets in.
                        String authProof = null;
                        if (AUTH_TOKEN != null) {
                            authProof = authenticate(client, in, out);
                            if (authProof == null) return;
                        }
                        conn = new ClientConnection(client, out);
                        activeClients.add(conn);
                        lastClientDisconnectedTime = 0;
                        cancelScreenRestore();

                        JSONObject greeting = new JSONObject().put("type", "greeting")
                                .put("version", PROTOCOL_VERSION)
                                .put("build", buildId == null ? JSONObject.NULL : buildId)
                                .put("status", "ready")
                                .put("capabilities", new JSONArray(capabilities()))
                                // Push sources that are live in THIS process (a refused listener = the backend polls).
                                .put("notification_listener", NotificationEvents.isConnected())
                                .put("thermal_listener", ThermalEvents.isRegistered())
                                // Our panel truth: PowerManager cannot see a raw blank, so the backend asks US.
                                .put("screen_blanked", isScreenBlankedByUs());
                        // Our half of the mutual handshake: only a holder of the key can write this.
                        if (authProof != null) Json.put(greeting, "auth_proof", authProof);
                        conn.enqueueResponse(greeting.toString());

                        conn.enqueue(getMediaJson(null, true).toString());
                        conn.enqueue(getFocusedWindowJson().toString());
                        conn.enqueue(TaskEvents.snapshotJson().toString());   // baseline for app presence
                        conn.enqueue(getVolumesJson().toString());
                        conn.enqueue(getHardwareStatesJson().toString());
                        conn.enqueue(Battery.updateJson().toString());
                        final ClientConnection greeted = conn;
                        rpcPool.execute(() -> {
                            greeted.enqueue(ThermalEvents.snapshotJson().toString());
                            greeted.enqueue(NotificationEvents.snapshotJson().toString()); // baseline notification list
                        });

                        String line;
                        while ((line = in.readLine()) != null) {
                            line = line.trim();
                            if (line.isEmpty()) continue;
                            String reqId = null;
                            Matcher m = ID_PREFIX_PATTERN.matcher(line);
                            if (m.find()) { reqId = m.group(1); line = line.substring(m.end()); }

                            if ("quit".equalsIgnoreCase(line) || "exit".equalsIgnoreCase(line)) {
                                Log.info("Daemon", "Received quit/exit. Terminating process.");
                                System.exit(0);
                            }

                            if (line.regionMatches(true, 0, "shell ", 0, 6) && AUTH_TOKEN != null) {
                                final ClientConnection replyTo = conn;
                                final String id = reqId;
                                SHELL.handle(line, response -> {
                                    if (id != null) Json.put(response, "req_id", id);
                                    replyTo.enqueueResponse(response.toString());
                                });
                                continue; // the reply comes from a shell thread; the next command is not held up
                            }

                            if (AUTH_TOKEN != null && FsWire.isFsCommand(line.split("\\s+", 2)[0])) {
                                final ClientConnection replyTo = conn;
                                final String id = reqId;
                                FS.handle(line, response -> {
                                    if (id != null) Json.put(response, "req_id", id);
                                    replyTo.enqueueResponse(response.toString());
                                });
                                continue; // answered from an fs thread; the next command is not held up
                            }

                            final String[] parts = line.split("\\s+");
                            final String command = line;
                            final String id = reqId;
                            final ClientConnection caller = conn;
                            Runnable reply = () -> {
                                JSONObject resp = CommandRouter.handleCommand(command, parts);
                                if (id != null) Json.put(resp, "req_id", id);
                                caller.enqueueResponse(resp.toString());
                            };
                            String verb = parts[0].toLowerCase();
                            if ("ping".equals(verb)) reply.run();
                            else if (POOLED_COMMANDS.contains(verb)) rpcPool.execute(reply);
                            else ordered.execute(reply);
                        }
                    } catch (Throwable ignored) {
                    } finally {
                        ordered.shutdownNow();
                        if (conn != null) conn.close();
                        else try { client.close(); } catch (Throwable ignoredToo) {} // never authenticated: no connection object
                        Log.info("Daemon", "Client disconnected.");
                    }
                }, "OpenDex-ClientThread").start();
            });
        } catch (Throwable t) {
            Log.error("Daemon", "Fatal: " + t.getMessage());
        }
        System.exit(1);                 // nobody can reach this process any more: the backend starts a new one
    }
}
