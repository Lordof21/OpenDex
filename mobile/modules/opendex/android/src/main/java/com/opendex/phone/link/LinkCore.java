package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager.NameNotFoundException;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.link.LinkMachine.Effect;
import com.opendex.phone.link.LinkMachine.Event;
import com.opendex.phone.link.LinkMachine.State;
import com.opendex.phone.link.PairStore.Pair;
import com.opendex.phone.link.Wire.Frame;
import com.opendex.phone.link.Wire.Problem;
import com.opendex.phone.pad.PadInput;
import java.io.IOException;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The one owner of the connection, for the whole process. Every field changes on the thread {@code opendex-link}; each
 * public method only leaves work there and returns. What the PC says is read on a thread of its own, and lines are
 * tried on another, because both wait.
 */
public final class LinkCore implements PadInput.Out {
    /** Called on the link thread with JSON text, so it must be quick. */
    public interface Listener {
        /** {@code LinkInfo} of src/protocol.ts. */
        void onLink(String json);

        void onMessage(String json);
    }

    private static final String TAG = "OpenDeXLink";
    /** Leaving the app for a moment (a permission window, the notification shade) does not end the connection. */
    private static final long LEAVE_MS = 2_000;
    /** The cable may be back at any moment, and asking the loopback costs nothing. */
    private static final long PROBE_MS = 500;
    private static final long SLOW_WRITE_MS = 1_000;
    private static final long CALL_MS = 2_000;

    @Nullable private static LinkCore instance;

    private final Handler link;
    private final ExecutorService lines = Executors.newSingleThreadExecutor(work -> new Thread(work, "opendex-line"));
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private final MotionQueue motions = new MotionQueue();
    private final int version;
    private PairStore store;
    private LinkMachine machine;

    // The connection
    @Nullable private Line line;
    @Nullable private Line.Streams control;
    private String pcVersion = "";
    private long pings;
    private long pingSent;
    private long pongHeard;
    private int rtt = -1;
    private long beats;
    private boolean held;
    private long lastPacket;
    private boolean trying;
    private boolean tryAgain;                  // a full search was asked for while a probe was still running
    private final byte[] packet = new byte[Wire.PACKET];

    private final Runnable leave = () -> on(Event.BACKGROUND, null);
    private final Runnable graceOver = () -> on(Event.GRACE_OVER, null);
    private final Runnable retry = () -> tryLines(false);
    private final Runnable probe = this::probe;
    private final Runnable ping = this::ping;
    private final Runnable beat = this::beat;
    private final Runnable motion = this::writeMotion;

    // Read by any thread
    private volatile boolean connected;
    private volatile String linkJson = "";
    private volatile String stateJson = "null";

    /** Any component of the process may be the first to ask: the app, the door, a tile. */
    public static synchronized LinkCore get(Context context) {
        if (instance == null) instance = new LinkCore(context.getApplicationContext());
        return instance;
    }

    private LinkCore(Context app) {
        HandlerThread thread = new HandlerThread("opendex-link", android.os.Process.THREAD_PRIORITY_DISPLAY);
        thread.start();
        link = new Handler(thread.getLooper());
        version = versionOf(app);
        link.post(() -> {   // the keystore is slow, and nobody on the UI thread may wait for it
            store = new PairStore(app);
            machine = new LinkMachine(store.current() != null);
            tell();
        });
    }

    private static int versionOf(Context app) {
        try {
            PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            return (int) info.getLongVersionCode();
        } catch (NameNotFoundException impossible) {   // it is this very app
            throw new IllegalStateException(impossible);
        }
    }

    // --- from other threads ---

    public int version() {
        return version;
    }

    public void addListener(Listener listener) {
        listeners.add(listener);
    }

    public void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    public void setForeground(boolean front) {
        link.removeCallbacks(leave);
        if (front) link.post(() -> on(Event.FOREGROUND, null));
        else link.postDelayed(leave, LEAVE_MS);
    }

    /**
     * Stores a pairing that the door received and connects with it. Waits for the disk.
     *
     * @throws IOException when it could not be stored; then nothing has changed
     */
    public void pair(Pair pair) throws IOException {
        call(() -> {
            store.add(pair);
            on(Event.PAIRED, null);
            on(Event.RETRY, null);
            lost();   // a running connection still has the old key, or belongs to another PC
            tell();
            return null;
        });
    }

    /** This phone's number. Waits for the link thread. */
    public String phoneId() throws IOException {
        return call(() -> store.phoneId());
    }

    /** The stored PCs. Waits for the link thread. */
    public List<Pair> pairs() throws IOException {
        return call(() -> store.list());
    }

    /** {@code {link, state, motion}}: what a screen needs before the first event. Waits for nothing. */
    public JSONObject snapshot() throws JSONException {
        return new JSONObject()
            .put("link", linkJson.isEmpty() ? JSONObject.NULL : new JSONObject(linkJson))
            .put("state", stateJson.equals("null") ? JSONObject.NULL : new JSONObject(stateJson))
            .put("motion", motions.times());
    }

    /** Dropped while not connected: a click that arrives late is worse than one that is lost. */
    @Override
    public void send(JSONObject message) {
        if (!connected) return;
        motions.seal();
        link.post(() -> write(message));
    }

    @Override
    public void sendMotion(int mode, int gesture, long seq, long time, int x, int y) {
        if (connected && motions.put(mode, gesture, seq, time, x, y)) link.post(motion);
    }

    @Override
    public void holdBeat(boolean on) {
        link.post(() -> {
            if (held == on) return;
            held = on;
            link.removeCallbacks(beat);
            if (on) link.postDelayed(beat, Wire.BEAT_MS);
        });
    }

    private interface Work<T> {
        T run() throws IOException;
    }

    private <T> T call(Work<T> work) throws IOException {
        FutureTask<T> task = new FutureTask<>(work::run);
        link.post(task);
        try {
            return task.get(CALL_MS, TimeUnit.MILLISECONDS);
        } catch (ExecutionException failed) {
            throw failed.getCause() instanceof IOException io ? io : new IOException(failed.getCause());
        } catch (TimeoutException slow) {
            throw new IOException("timeout", slow);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IOException("timeout", stopped);
        }
    }

    // --- the link thread ---

    private void on(Event event, @Nullable String detail) {
        State before = machine.state();
        String why = machine.reason();
        if (event == Event.BACKGROUND && before == State.CONNECTED) say(Wire.message("bye", "reason", "background"));
        Set<Effect> effects = machine.on(event, detail);
        connected = machine.state() == State.CONNECTED;
        for (Effect effect : effects) {
            switch (effect) {
                case CLOSE_ALL -> close();
                case START_GRACE -> link.postDelayed(graceOver, Wire.SILENCE_MS);
                case TRY_LINES -> tryLines(false);
                case SCHEDULE_RETRY -> {
                    link.removeCallbacks(retry);
                    link.postDelayed(retry, machine.retryIn());
                }
            }
        }
        link.removeCallbacks(probe);
        if (probes()) link.postDelayed(probe, PROBE_MS);
        if (!machine.searching()) link.removeCallbacks(retry);
        if (machine.state() != State.GRACE) link.removeCallbacks(graceOver);
        if (machine.state() != before || !Objects.equals(machine.reason(), why)) tell();
    }

    /** Not after a refusal: the PC was there and said no, so it is asked again at the slower pace. */
    private boolean probes() {
        State state = machine.state();
        return state == State.GRACE || state == State.RECONNECTING
            || state == State.WAITING && "no_answer".equals(machine.reason());
    }

    private void probe() {
        tryLines(true);
        if (probes()) link.postDelayed(probe, PROBE_MS);
    }

    private void close() {
        connected = false;
        link.removeCallbacks(ping);
        motions.clear();
        if (control != null) quietly(control);
        if (line != null) line.close();
        control = null;
        line = null;
        rtt = -1;
        stateJson = "null";
    }

    // --- finding the PC ---

    private record Found(
        @Nullable Line line, @Nullable Line.Streams streams, @Nullable JSONObject ready, String code) {}

    /** A quiet search is one that nobody waits for: that it found nothing is no news. */
    private void tryLines(boolean quiet) {
        Pair pair = store.current();
        if (pair == null || !machine.searching()) return;
        if (trying) {
            tryAgain |= !quiet;
            return;
        }
        trying = true;
        String phone = store.phoneId();
        lines.execute(() -> {
            Found found = overUsb(new Handshake.Caller(phone, version, pair.key()));
            link.post(() -> tried(pair, found, quiet));
        });
    }

    /** The first port whose listener proves to hold the key. A refusal counts only when no port does. */
    private static Found overUsb(Handshake.Caller caller) {
        String code = "no_answer";
        for (int port : Wire.TCP_PORTS) {
            UsbLine line = new UsbLine(port);
            Line.Streams streams = null;
            try {
                streams = line.open();
                streams.readTimeout(Wire.GREETING_MS);
                JSONObject ready = Handshake.run(streams.in(), streams.out(), caller, port, "control", null);
                streams.readTimeout(Wire.SILENCE_MS);
                return new Found(line, streams, ready, "");
            } catch (Problem problem) {
                if (streams != null) quietly(streams);
                switch (problem.code) {
                    case "bad_proof" -> code = "unknown_phone";   // someone listens there who has no key of ours
                    case "bad_frame", "lost" -> { }               // or something that is not OpenDeX at all
                    default -> code = problem.code;
                }
            } catch (IOException closed) {
                if (streams != null) quietly(streams);
            }
        }
        return new Found(null, null, null, code);
    }

    private void tried(Pair pair, Found found, boolean quiet) {
        trying = false;
        boolean again = tryAgain;
        tryAgain = false;
        if (found.streams() != null && found.line() != null && found.ready() != null) {
            if (machine.searching() && pair == store.current()) {
                connect(pair, found.line(), found.streams(), found.ready());
                return;
            }
            quietly(found.streams());   // the user left or paired anew meanwhile
            again = true;
        } else if (!found.code().equals("no_answer")) {
            if (found.code().equals("unknown_phone")) store.invalidate(pair.pc());
            on(Event.REFUSED, found.code());
        } else if (!quiet) {
            on(Event.FAILED, "no_answer");
        }
        if (again) tryLines(false);
    }

    private void connect(Pair pair, Line nextLine, Line.Streams streams, JSONObject ready) {
        line = nextLine;
        control = streams;
        pcVersion = ready.optString("pc_version");
        store.update(pair.pc(), ready);
        Log.i(TAG, "connected over " + nextLine.name());
        JSONObject state = ready.optJSONObject("state");
        if (state != null) stateJson = state.toString();
        on(Event.READY, null);
        tellMessage(ready.toString());
        Thread reader = new Thread(() -> read(streams), "opendex-control");
        reader.start();
        ping();
    }

    // --- reading ---

    /** The reader's own thread. It knows only its streams: whoever replaces them is not disturbed by its end. */
    private void read(Line.Streams streams) {
        try {
            for (Frame frame = Wire.readFrame(streams.in(), "control"); frame != null;
                    frame = Wire.readFrame(streams.in(), "control")) {
                if (frame.kind() != Wire.JSON) continue;
                JSONObject message = Wire.readJson(frame.body());
                String text = new String(frame.body(), UTF_8);
                link.post(() -> {
                    if (control == streams) onMessage(message, text);
                });
            }
        } catch (IOException ended) {   // silence, a broken cable or nonsense: the same to the user
            Log.i(TAG, "control ended: " + (ended instanceof Problem problem ? problem.code : "lost"));
        }
        link.post(() -> {
            if (control == streams) on(Event.LOST, null);
        });
    }

    private void onMessage(JSONObject message, String text) {
        switch (message.optString("t")) {
            case "pong" -> {
                if (message.optLong("n") != pings) return;
                pongHeard = SystemClock.uptimeMillis();
                rtt = (int) (pongHeard - pingSent);
                tell();
            }
            case "bye" -> on(Event.BYE, message.optString("reason"));
            case "state" -> {
                stateJson = text;
                tellMessage(text);
            }
            default -> tellMessage(text);
        }
    }

    // --- writing: only here, so that frames never mix ---

    private void write(JSONObject message) {
        if (connected) say(message);
    }

    private void say(JSONObject message) {
        if (control == null) return;
        long start = SystemClock.uptimeMillis();
        try {
            Wire.writeJson(control.out(), message);
        } catch (IOException broken) {
            lost();
            return;
        }
        if (SystemClock.uptimeMillis() - start > SLOW_WRITE_MS) lost();
    }

    private void lost() {
        if (machine.state() == State.CONNECTED) on(Event.LOST, null);
    }

    private void writeMotion() {
        if (!motions.take() || line == null) return;
        lastPacket = SystemClock.uptimeMillis();
        if (!line.datagram(packet, motions.packet(packet, true))) writePacket(motions.packet(packet, false));
    }

    private void beat() {
        if (!held) return;
        long quiet = SystemClock.uptimeMillis() - lastPacket;
        if (line != null && quiet >= Wire.BEAT_MS) {
            quiet = 0;
            lastPacket = SystemClock.uptimeMillis();
            beats++;
            if (!line.datagram(packet, Wire.beat(packet, true, beats))) writePacket(Wire.beat(packet, false, beats));
        }
        if (held) link.postDelayed(beat, Math.max(1, Wire.BEAT_MS - quiet));
    }

    private void writePacket(int length) {
        if (control == null) return;
        try {
            control.out().write(packet, 0, length);
        } catch (IOException broken) {
            lost();
            return;
        }
        if (SystemClock.uptimeMillis() - lastPacket > SLOW_WRITE_MS) lost();
    }

    private void ping() {
        if (!connected) return;
        pingSent = SystemClock.uptimeMillis();
        say(Wire.message("ping", "n", ++pings, "at", pingSent & 0xFFFFFFFFL,
            "heard", rtt < 0 ? null : pongHeard & 0xFFFFFFFFL));
        link.postDelayed(ping, Wire.PING_MS);
    }

    // --- telling the screens ---

    private void tell() {
        try {
            Pair pair = store.current();
            JSONArray pcs = new JSONArray();
            for (Pair one : store.list()) {
                pcs.put(new JSONObject().put("id", one.pc()).put("name", one.name())
                    .put("wired", one.wired()).put("valid", one.valid()));
            }
            linkJson = new JSONObject()
                .put("link", machine.state().name())
                .put("reason", machine.reason() == null ? JSONObject.NULL : machine.reason())
                .put("line", line == null ? JSONObject.NULL : line.name())
                .put("rtt", rtt < 0 ? JSONObject.NULL : rtt)
                .put("pc", pair == null ? JSONObject.NULL : new JSONObject().put("id", pair.pc())
                    .put("name", pair.name()).put("version", pcVersion)
                    .put("endpoint", pair.endpoint().substring(0, Math.min(16, pair.endpoint().length()))))
                .put("pcs", pcs).toString();
        } catch (JSONException impossible) {   // constant names, no numbers that are not finite
            throw new IllegalStateException(impossible);
        }
        for (Listener listener : listeners) listener.onLink(linkJson);
    }

    private void tellMessage(String text) {
        for (Listener listener : listeners) listener.onMessage(text);
    }

    private static void quietly(Line.Streams streams) {
        try {
            streams.close();
        } catch (IOException alreadyGone) {
            // closing a socket that the other side has closed
        }
    }
}
