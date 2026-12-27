package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager.NameNotFoundException;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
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
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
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

        /** Something that a finger can feel; the screens have no use for it. */
        default void onFeel(String kind) {}
    }

    private static final String TAG = "OpenDeXLink";
    /** Leaving the app for a moment (a permission window, the notification shade) does not end the connection. */
    private static final long LEAVE_MS = 2_000;
    /** The cable may be back at any moment, and asking the loopback costs nothing. */
    private static final long PROBE_MS = 500;
    /** Nobody was there. After a refusal the PC is asked again at the slower pace: it was there and said no. */
    private static final Set<String> UNREACHED =
        Set.of("no_answer", "no_network", "other_network", "firewall", "pc_asleep", "pc_off");
    private static final int AIR_MS = 3_000;
    /** The cable is worth this much waiting when the network was faster. */
    private static final long CABLE_FIRST_MS = 100;
    private static final long CABLE_CHECK_MS = 5_000;
    private static final long WAKING_MS = 60_000;
    private static final long WAKING_RETRY_MS = 3_000;
    private static final int CONSENT_MS = 125_000;   // the PC gives up after 120 seconds and says so
    /** What a line says when nobody on it is the PC. */
    private static final Set<String> UNSAID = Set.of("lost", "timeout", "no_network", "bad_frame", "bad_proof");
    private static final long SLOW_WRITE_MS = 1_000;
    private static final long CALL_MS = 2_000;
    private static final long MOVING_MS = 100;
    /** So long the app looks for a PC that has called it from the background, and stays there without a task. */
    private static final long VISIT_MS = 20_000;
    private static final long TAKEN_MS = 3_000;
    /** A network that has just come has no address yet. */
    private static final long SETTLE_MS = 1_500;

    @Nullable private static LinkCore instance;

    private final Handler link;
    private final Context app;
    private final ExecutorService lines = Executors.newSingleThreadExecutor(work -> new Thread(work, "opendex-line"));
    private final ExecutorService air = Executors.newSingleThreadExecutor(work -> new Thread(work, "opendex-air"));
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private final MotionQueue motions = new MotionQueue();
    private final Requests requests;
    private final PcFinder finder;
    private final Pictures pictures;
    private final int version;
    private PairStore store;
    private LinkMachine machine;

    // The connection
    @Nullable private Line line;
    @Nullable private Line.Streams control;
    private String pcVersion = "";
    @Nullable private volatile String farewell;         // the PC went to sleep or was switched off, and has not been back
    private long pings;
    private long pingSent;
    private long pongHeard;
    private int rtt = -1;
    private long beats;
    private boolean held;
    private volatile long lastPacket;
    private final Set<Channel> channels = ConcurrentHashMap.newKeySet();
    private long wakingUntil;                  // a PC needs its time to wake up, so it is asked more often
    private boolean trying;
    private boolean tryAgain;                  // a full search was asked for while a probe was still running
    private boolean switching;                 // from the network to the cable, while the connection goes on
    private boolean lostMeanwhile;
    /**
     * This phone's one end in the network, for the pad, the PC's calls and adb. Never a second one with the same identity: the PC
     * knows a phone by its identity, not by its port, and would call the end that does not listen. Guarded by {@link #airDoor}.
     */
    @Nullable private IrohWire wire;
    private int carriers;                      // tunnels that use it; it is not closed under them. Guarded by airDoor
    private final Object airDoor = new Object();
    @Nullable private Thread pairing;          // the one that a QR code started
    private final byte[] packet = new byte[Wire.PACKET];
    private final ArrayDeque<Touch> touches = new ArrayDeque<>();   // guarded by itself

    private final PowerManager.WakeLock awake;
    private boolean waits;                     // TunnelService keeps the process alive, so the PC can call
    private boolean visited;                   // the PC in this network has been told that the phone is here
    private boolean parted;                    // the user has disconnected in the app

    private final Runnable leave = () -> hangUp("background");
    private final Runnable visitOver = this::endVisit;
    private final Runnable arrive = this::arrive;
    private final Runnable graceOver = () -> on(Event.GRACE_OVER, null);
    private final Runnable retry = () -> tryLines(false);
    private final Runnable probe = this::probe;
    private final Runnable considerCable = this::considerCable;
    private final Runnable ping = this::ping;
    private final Runnable beat = this::beat;
    private final Runnable motion = this::writeMotion;
    private final Runnable touch = this::writeTouch;

    // Read by any thread
    private volatile boolean connected;
    private volatile boolean front;
    private volatile boolean busy;
    private volatile boolean visiting;         // called by the PC while the app is in the background
    private volatile String linkJson = "";
    private volatile String stateJson = "null";
    /** What can be adjusted, and when the PC said so: it says it again only when it changes. */
    private volatile Said sources = new Said("null", 0);

    private record Said(String json, long at) {}
    @Nullable private volatile Consumer<Wire.Cursor> pointer;

    /** Any component of the process may be the first to ask: the app, the door, a tile. */
    public static synchronized LinkCore get(Context context) {
        if (instance == null) instance = new LinkCore(context.getApplicationContext());
        return instance;
    }

    private LinkCore(Context app) {
        HandlerThread thread = new HandlerThread("opendex-link", android.os.Process.THREAD_PRIORITY_DISPLAY);
        thread.start();
        link = new Handler(thread.getLooper());
        this.app = app;
        requests = new Requests(link);
        finder = new PcFinder(app, link, this::networkChanged, this::nearer);
        version = versionOf(app);
        pictures = new Pictures(app.getCacheDir());
        awake = app.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "opendex:visit");
        awake.setReferenceCounted(false);
        link.post(() -> {   // the keystore is slow, and nobody on the UI thread may wait for it
            pictures.clear();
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

    public boolean isConnected() {
        return connected;
    }

    /** The name of the PC that is there now, or null. */
    @Nullable
    public String connectedPc() {
        try {
            return connected ? new JSONObject(linkJson).getJSONObject("pc").getString("name") : null;
        } catch (JSONException between) {   // it is just coming or going
            return null;
        }
    }

    public boolean isInFront() {
        return front;
    }

    public void addListener(Listener listener) {
        listeners.add(listener);
    }

    public void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    public void setForeground(boolean isFront) {
        front = isFront;
        if (isFront) {
            link.post(() -> parted = false);
            keepWaiting();
        }
        stayOrLeave();
    }

    /** Something is on its way to the PC: the line is looked for and held, also while the app is not in front. */
    public void setBusy(boolean isBusy) {
        if (busy == isBusy) return;
        busy = isBusy;
        if (!front) stayOrLeave();
    }

    private void stayOrLeave() {
        link.removeCallbacks(leave);
        if (front || busy || visiting) link.post(() -> on(Event.FOREGROUND, null));
        else link.postDelayed(leave, LEAVE_MS);
    }

    /** Starts the service that waits for the PC, if there is one to wait for and the user has not switched it off. */
    public void keepWaiting() {
        link.post(() -> {
            if (store.current() != null && TunnelService.mayWait(app)) TunnelService.waitForPc(app);
        });
    }

    /** Said by the service: from now on the PC may call, or the process may end at any time. */
    void setWaiting(boolean on) {
        link.post(() -> {
            // A PC that has not heard yet that it was forgotten may have started the service once more, over the cable.
            if (on && store.current() == null) TunnelService.stopWaiting(app);
            if (waits == on) return;
            waits = on;
            restOrHear();
            watchNetworks();
        });
    }

    /** Whether a finger is moving the pointer at this moment. */
    public boolean isMoving() {
        return SystemClock.uptimeMillis() - lastPacket < MOVING_MS;
    }

    /**
     * Opens a channel beside the connection that stands, with a handshake of its own. Waits, so never on the UI or the
     * link thread. {@code more} is what {@code hello} has to say beyond the channel's name.
     */
    public Channel openChannel(String name, JSONObject more) throws IOException {
        record Way(Line line, Handshake.Caller caller) {}
        Way way = call(() -> {
            Pair pair = store.current();
            if (!connected || line == null || pair == null) throw new Problem("lost");
            return new Way(line, new Handshake.Caller(store.phoneId(), version, overAir() ? null : pair.key()));
        });
        Line.Streams streams = way.line().open();
        Channel channel = new Channel(streams, name);
        try {
            streams.readTimeout(Wire.GREETING_MS);
            Handshake.run(streams.in(), streams.out(), way.caller(), way.line().port(), name, more);
            streams.readTimeout(0);              // a picture in which nothing moves is silent
        } catch (IOException problem) {
            channel.close();
            throw problem;
        }
        channels.add(channel);
        if (!connected) close(channel);          // the line went while it was being opened
        return channel;
    }

    /** Every channel that {@link #openChannel} gave comes back here. */
    public void close(Channel channel) {
        channels.remove(channel);
        channel.close();
    }

    /** A message of our own for the screens. */
    public void announce(JSONObject message) {
        link.post(() -> tellMessage(message.toString()));
    }

    /** Connects with this PC, from any state. A screen asks, so the app is in front. */
    public void usePc(String pc) {
        link.post(() -> {
            try {
                store.select(pc);
            } catch (IOException notStored) {
                Log.w(TAG, "the chosen PC could not be stored");   // the last one stays
            }
            parted = false;
            hangUp("user");
            on(Event.FOREGROUND, null);
        });
    }

    /** Until the app comes to the front anew, or the user picks a PC. */
    public void disconnect() {
        link.post(() -> {
            parted = true;
            hangUp("user");
        });
    }

    /**
     * Forgets a pairing, or with an empty name all of them. Waits for the disk.
     *
     * @throws IOException when it could not be stored; then the pairing still stands
     */
    public void forget(String pc) throws IOException {
        call(() -> {
            Pair before = store.current();
            Set<String> gone = new HashSet<>();
            try {
                for (Pair pair : store.list()) {
                    if (!pc.isEmpty() && !pc.equals(pair.pc())) continue;
                    store.remove(pair.pc());
                    gone.add(pair.endpoint());
                }
            } finally {   // some of them may be gone all the same
                TunnelService.endFor(app, gone);
                if (store.current() != before) {
                    if (connected) say(Wire.message("bye", "reason", "unpaired"));   // the PC forgets the phone as well
                    on(Event.UNPAIRED, null);
                    if (store.current() != null) on(Event.PAIRED, null);
                    visited = false;
                }
                if (store.current() == null) TunnelService.stopWaiting(app);
                tell();
            }
            return null;
        });
    }

    /** Wakes the current PC and looks for it at once. {@code done} comes on the link thread, null when all went well. */
    public void wake(Consumer<String> done) {
        link.post(() -> {
            Pair pair = store.current();
            if (pair == null) {
                done.accept("no_answer");
                return;
            }
            lines.execute(() -> {
                String code = null;
                try {
                    PcFinder.wake(pair);
                } catch (IOException notSent) {
                    code = "no_network";
                }
                String result = code;
                link.post(() -> {
                    done.accept(result);
                    wakingUntil = SystemClock.uptimeMillis() + WAKING_MS;
                    on(Event.RETRY, null);
                });
            });
        });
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
            visited = parted = false;
            keepWaiting();
            return null;
        });
    }

    /**
     * Pairs with the PC whose QR code this is. {@code digits} gets what is typed at the PC, and {@code done} null or why
     * it did not come to a pairing; both on the link thread. A second call ends the first.
     */
    public void pairFromLink(String url, Consumer<String> digits, Consumer<String> done) {
        link.post(() -> {
            stopPairing();
            byte[] secret = store.secret();
            Handshake.Caller caller = new Handshake.Caller(store.phoneId(), version, null);
            Thread thread = new Thread(() -> {
                String code = null;
                try {
                    pair(askConsent(QrCode.read(url), secret, caller, text -> link.post(() -> digits.accept(text))));
                } catch (Problem problem) {
                    code = problem.code;
                } catch (IOException notStored) {
                    code = "write_failed";
                }
                String result = code;
                link.post(() -> done.accept(result));
            }, "opendex-pair");
            pairing = thread;
            thread.start();
        });
    }

    /** The PC notices it and takes its question away. */
    public void leavePairing() {
        link.post(this::stopPairing);
    }

    private void stopPairing() {
        if (pairing != null) pairing.interrupt();
        pairing = null;
    }

    /** Has an endpoint of its own: a search for another PC may go on beside it. */
    private Pair askConsent(QrCode qr, byte[] secret, Handshake.Caller caller, Consumer<String> digits)
            throws IOException {
        String own = Handshake.hex(IrohWire.idOf(app, secret));
        IrohWire wire = IrohWire.bind(app, secret);
        try {
            Line line;
            try {
                line = IrohLine.connect(wire, qr.endpoint(), qr.addrs(), AIR_MS);
            } catch (Problem nobody) {
                throw new Problem(finder.diagnose(null, "", qr.addrs()));
            }
            try (Line.Streams streams = line.open()) {
                digits.accept(qr.digits(own));
                streams.readTimeout(CONSENT_MS);
                JSONObject more = Wire.message(
                    "hello", "endpoint", own, "model", Build.MODEL, "code_proof", qr.proof(own));
                JSONObject result = Handshake.run(streams.in(), streams.out(), caller, 0, "pair", more);
                JSONObject said = result.optJSONObject("data");
                if (said == null || !qr.endpoint().equals(said.optString("endpoint"))) throw new Problem("bad_message");
                return Pair.of(said);
            } catch (Problem problem) {   // a code that is over gets no answer at all
                throw UNSAID.contains(problem.code) ? new Problem("pair_closed") : problem;
            } finally {
                line.close();
            }
        } finally {
            wire.close();
        }
    }

    /** This phone's identity on the wireless line, 64 hex digits. Waits for the link thread. */
    public String endpoint() throws IOException {
        return Handshake.hex(IrohWire.idOf(app, call(() -> store.secret())));
    }

    /** All that a connection beside this one needs. */
    record Way(IrohWire wire, String endpoint, List<String> addrs, Handshake.Caller caller) {}

    /** The wire is the one of the whole app: {@link #giveBack} when it is not needed any more. Null when no PC is paired, or the paired one has no wireless line. */
    @Nullable
    Way ownWay() throws IOException {
        record Known(Pair pair, byte[] secret, String phone) {}
        Known known = call(() -> new Known(store.current(), store.secret(), store.phoneId()));
        if (known.pair() == null || known.pair().endpoint().isEmpty()) return null;
        List<String> addrs = finder.addressesOf(known.pair());
        IrohWire shared;
        synchronized (airDoor) {
            shared = openAir(known.secret());
            carriers++;
        }
        return new Way(shared, known.pair().endpoint(), addrs, new Handshake.Caller(known.phone(), version, null));
    }

    /** What {@link #ownWay} gave is not used any more. */
    void giveBack() {
        synchronized (airDoor) {
            carriers--;
        }
        link.post(this::restOrHear);
    }

    /** This phone's number. Waits for the link thread. */
    public String phoneId() throws IOException {
        return call(() -> store.phoneId());
    }

    /** The PC that the app belongs to now, whether it is there or not. Waits for the link thread. */
    @Nullable
    public Pair current() throws IOException {
        return call(() -> store.current());
    }

    /** The stored PCs. Waits for the link thread. */
    public List<Pair> pairs() throws IOException {
        return call(() -> store.list());
    }

    /** {@code {link, state, sources, sources_age, motion, pictures}}: what a screen needs before the first event. Waits for nothing. */
    public JSONObject snapshot() throws JSONException {
        Said heard = sources;
        return new JSONObject()
            .put("sources", heard.json().equals("null") ? JSONObject.NULL : new JSONObject(heard.json()))
            .put("sources_age", SystemClock.uptimeMillis() - heard.at())
            .put("link", linkJson.isEmpty() ? JSONObject.NULL : new JSONObject(linkJson))
            .put("state", stateJson.equals("null") ? JSONObject.NULL : new JSONObject(stateJson))
            .put("motion", motions.times())
            .put("pictures", pictures.paths());
    }

    /** Dropped while not connected: a click that arrives late is worse than one that is lost. */
    @Override
    public void send(JSONObject message) {
        if (!connected) return;
        motions.seal();
        link.post(() -> write(message));
    }

    /** Asks the PC something. The answer comes once, on the link thread. */
    public void request(JSONObject message, Requests.Answer answer) {
        motions.seal();
        link.post(() -> {
            try {
                if (connected) say(requests.number(message, answer));
                else answer.on(Requests.timeout());
            } catch (JSONException impossible) {   // a number under a constant name
                throw new IllegalStateException(impossible);
            }
        });
    }

    /** Asks OpenDeX on the PC to update this app. Also works while the PC refuses the app because it is too old. */
    public void askUpdate(Requests.Answer answer) {
        link.post(() -> {
            Pair pair = store.current();
            if (pair == null || !"proto_app_old".equals(machine.reason())) {
                request(Wire.message("update.ask"), answer);
                return;
            }
            Handshake.Caller caller = new Handshake.Caller(store.phoneId(), version, pair.key());
            lines.execute(() -> {
                JSONObject result = askRefused(caller);
                link.post(() -> answer.on(result));
            });
        });
    }

    @Override
    public void sendMotion(int mode, int gesture, long seq, long time, int x, int y) {
        if (connected && motions.put(mode, gesture, seq, time, x, y)) link.post(motion);
    }

    private record Touch(byte[] frame, int length, boolean isMove) {}

    /**
     * All fingers on a live picture, as {@link Wire#touch} has written them. {@code isMove}: none of them has landed or
     * lifted, so the next one may take its place while it waits. The array belongs to the link from now on.
     */
    public void sendTouch(byte[] frame, int length, boolean isMove) {
        if (!connected) return;
        motions.seal();
        synchronized (touches) {
            Touch before = touches.peekLast();
            if (isMove && before != null && before.isMove()) touches.removeLast();
            touches.add(new Touch(frame, length, isMove));
        }
        link.post(touch);
    }

    /** Where the PC's pointer is on the live picture. Called on a thread of the line; null ends it. */
    public void followPointer(@Nullable Consumer<Wire.Cursor> follower) {
        pointer = follower;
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

    /** The end that this side wants. The PC lets go of every button at once, and does not wait for the silence. */
    private void hangUp(String why) {
        if (connected) say(Wire.message("bye", "reason", why));
        on(Event.BACKGROUND, null);
    }

    private void on(Event event, @Nullable String detail) {
        State before = machine.state();
        String why = machine.reason();
        Set<Effect> effects = machine.on(event, detail);
        connected = machine.state() == State.CONNECTED;
        for (Effect effect : effects) {
            switch (effect) {
                case CLOSE_ALL -> close();
                case START_GRACE -> link.postDelayed(graceOver, Wire.SILENCE_MS);
                case TRY_LINES -> tryLines(false);
                case SCHEDULE_RETRY -> {
                    link.removeCallbacks(retry);
                    boolean waking = SystemClock.uptimeMillis() < wakingUntil;
                    link.postDelayed(retry, waking ? WAKING_RETRY_MS : machine.retryIn());
                }
            }
        }
        link.removeCallbacks(probe);
        if (probes()) link.postDelayed(probe, PROBE_MS);
        if (!machine.searching()) link.removeCallbacks(retry);
        if (machine.state() != State.GRACE) link.removeCallbacks(graceOver);
        watchNetworks();
        if (machine.state() != before) restOrHear();
        if (machine.state() != before || !Objects.equals(machine.reason(), why)) tell();
    }

    private void watchNetworks() {
        finder.watch(waits || machine.searching() || overAir(), machine.searching());
    }

    // --- in the background: the PC calls (opendex_remote/knock.py), this side only listens ---

    /** Without a connection the wire is closed, or it stays open for the PC's call. */
    private void restOrHear() {
        if (connected || machine.searching()) return;
        if (!waits || store.current() == null) {
            air.execute(this::closeAir);
            return;
        }
        byte[] secret = store.secret();
        air.execute(() -> {
            try {
                openAir(secret);
            } catch (IOException noNetwork) {
                Log.i(TAG, "nobody can call: no wire");       // the next network brings a new attempt
            }
        });
    }

    /** iroh's thread. */
    private void onCall(byte[] id, boolean wanted) {
        String caller = Handshake.hex(id);
        link.post(() -> {
            Pair pair = store.current();
            if (pair == null || !caller.equals(pair.endpoint())) return;
            if (wanted) TunnelService.missed();
            if (front || busy) nearer();
            else if (waits && !parted && machine.state() == State.IDLE && (wanted || !visited)) visit();
        });
    }

    /** Another network: a PC that is there may be waiting, and does not know yet that the phone has come. */
    private void arrive() {
        if (waits && !front && !busy && !parted && machine.state() == State.IDLE && finder.isLocal()) visit();
    }

    private void visit() {
        visiting = true;
        awake.acquire(VISIT_MS + 2 * LEAVE_MS);
        link.removeCallbacks(visitOver);
        link.postDelayed(visitOver, VISIT_MS);
        on(Event.FOREGROUND, null);
    }

    private void endVisit() {
        link.removeCallbacks(visitOver);
        visiting = false;
        if (!front && !busy) hangUp("background");
        if (awake.isHeld()) awake.release();
    }

    private boolean probes() {
        if (!front && !busy) return false;     // the cable has its own way to start the app
        State state = machine.state();
        return state == State.GRACE || state == State.RECONNECTING || unreached();
    }

    private boolean unreached() {
        return machine.state() == State.WAITING && machine.reason() != null && UNREACHED.contains(machine.reason());
    }

    private boolean overAir() {
        return line instanceof IrohLine;
    }

    private void networkChanged() {
        air.execute(() -> {
            synchronized (airDoor) {
                if (wire != null) wire.networkChanged();
            }
        });
        visited = false;
        restOrHear();
        link.removeCallbacks(arrive);
        link.postDelayed(arrive, SETTLE_MS);
        nearer();
    }

    private void nearer() {
        if (unreached()) on(Event.RETRY, null);
    }

    /** Waits for the network's port, so never on the link thread. */
    private IrohWire openAir(byte[] secret) throws IOException {
        synchronized (airDoor) {
            if (wire == null) wire = IrohWire.bind(app, secret, this::onCall);
            return wire;
        }
    }

    private void closeAir() {
        synchronized (airDoor) {
            if (carriers > 0) return;          // `giveBack` asks again
            if (wire != null) wire.close();
            wire = null;
        }
    }

    private void probe() {
        tryLines(true);
        if (probes()) link.postDelayed(probe, PROBE_MS);
    }

    private void close() {
        connected = false;
        link.removeCallbacks(ping);
        link.removeCallbacks(considerCable);
        motions.clear();
        synchronized (touches) {
            touches.clear();
        }
        requests.lost();
        for (Channel channel : channels) close(channel);
        if (control != null) quietly(control);
        if (line != null) line.close();
        control = null;
        line = null;
        rtt = -1;
        stateJson = "null";
        sources = new Said("null", 0);
    }

    // --- finding the PC ---

    private record Found(
        @Nullable Line line, @Nullable Line.Streams streams, @Nullable JSONObject ready, String code) {

        static final Found NOBODY = new Found(null, null, null, "no_answer");

        boolean reached() {
            return line != null && streams != null && ready != null;
        }

        void drop() {
            if (streams != null) quietly(streams);
            if (line != null) line.close();
        }
    }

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
        byte[] secret = store.secret();
        // Asking the network costs battery, so while the user reads why there is no PC only the cable is asked.
        boolean wide = !quiet || machine.state() != State.WAITING;
        Race race = new Race(CABLE_FIRST_MS);
        CompletableFuture<Found> cable = CompletableFuture.supplyAsync(() -> {
            boolean won = false;
            try {
                Found found = overUsb(new Handshake.Caller(phone, version, pair.key()), race::cableMay);
                won = found.reached();
                return found;
            } finally {
                race.cableEnded(won);
            }
        }, lines);
        CompletableFuture<Found> network = !wide ? CompletableFuture.completedFuture(Found.NOBODY)
            : CompletableFuture.supplyAsync(() -> overAir(pair, secret, phone, race::airMay), air).exceptionally(broken -> {
                Log.e(TAG, "no wireless line", broken);   // the cable still works
                return Found.NOBODY;
            });
        better(cable, network).thenAccept(found -> {
            // Only for a search that somebody waits for: it lists the phone's networks.
            String why = found.reached() || quiet ? "" : finder.diagnose(farewell, pair.announcedAs(), pair.addrs());
            link.post(() -> tried(pair, found, why));
        });
    }

    /** The cable when both lead to the PC, unless it takes noticeably longer. The other one is closed. */
    private static CompletableFuture<Found> better(CompletableFuture<Found> cable, CompletableFuture<Found> network) {
        CompletableFuture<Found> best = new CompletableFuture<>();
        cable.thenAccept(found -> {
            if (found.reached() && !best.complete(found)) found.drop();
        });
        network.thenAccept(found -> {
            if (!found.reached()) return;
            CompletableFuture<Void> patience = new CompletableFuture<Void>()
                .completeOnTimeout(null, CABLE_FIRST_MS, TimeUnit.MILLISECONDS);
            CompletableFuture.anyOf(cable, patience).thenRun(() -> {
                if (cable.getNow(Found.NOBODY).reached() || !best.complete(found)) found.drop();
            });
        });
        // A refusal is news, silence is not.
        cable.thenAcceptBoth(network, (first, second) -> {
            if (!first.reached() && !second.reached()) best.complete(first == Found.NOBODY ? second : first);
        });
        return best;
    }

    private Found overAir(Pair pair, byte[] secret, String phone, BooleanSupplier may) {
        List<String> addrs = finder.addressesOf(pair);
        if (pair.endpoint().isEmpty() || addrs.isEmpty()) return Found.NOBODY;
        Line line = null;
        try {
            line = IrohLine.connect(openAir(secret), pair.endpoint(), addrs, AIR_MS);
            return greet(line, new Handshake.Caller(phone, version, null), may);
        } catch (IOException problem) {
            if (line != null) line.close();
            return problem instanceof Problem said && !UNSAID.contains(said.code)
                ? new Found(null, null, null, said.code) : Found.NOBODY;
        }
    }

    /** The first port whose listener proves to hold the key. A refusal counts only when no port does. */
    private static Found overUsb(Handshake.Caller caller, BooleanSupplier may) {
        String code = "no_answer";
        for (int port : Wire.TCP_PORTS) {
            try {
                return greet(new UsbLine(port), caller, may);
            } catch (Problem problem) {
                if (problem.code.equals("bad_proof")) code = "unknown_phone";   // someone who has no key of ours
                else if (!UNSAID.contains(problem.code)) code = problem.code;   // or something that is no OpenDeX
            } catch (IOException closed) {
                // the next port, or nobody
            }
        }
        return code.equals("no_answer") ? Found.NOBODY : new Found(null, null, null, code);
    }

    private static Found greet(Line line, Handshake.Caller caller, BooleanSupplier may) throws IOException {
        Line.Streams streams = line.open();
        try {
            streams.readTimeout(Wire.GREETING_MS);
            JSONObject ready = Handshake.run(streams.in(), streams.out(), caller, line.port(), "control", null, may);
            streams.readTimeout(Wire.SILENCE_MS);
            return new Found(line, streams, ready, "");
        } catch (IOException problem) {
            quietly(streams);
            throw problem;
        }
    }

    /**
     * The network is slower and costs battery, so a cable takes over as soon as it is there. The PC ends the old
     * connection when the new one stands, and nothing of that is news to the user.
     */
    private void considerCable() {
        link.postDelayed(considerCable, CABLE_CHECK_MS);
        Pair pair = store.current();
        boolean busy = held || SystemClock.uptimeMillis() - lastPacket < CABLE_CHECK_MS;
        if (switching || busy || pair == null) return;
        switching = true;
        lostMeanwhile = false;
        Line.Streams before = control;
        Handshake.Caller caller = new Handshake.Caller(store.phoneId(), version, pair.key());
        lines.execute(() -> {
            Found found = overUsb(caller, () -> true);
            link.post(() -> {
                switching = false;
                if (control != before) {
                    found.drop();
                } else if (found.reached()) {
                    close();
                    connect(pair, found);
                    tell();   // for the screens nothing but the name of the line has changed
                } else if (lostMeanwhile) {
                    on(Event.LOST, null);
                }
            });
        });
    }

    /** The line that the PC refused still takes this one question (docs/PHONE_APP_PROTOCOL.md, "When a refusal comes"). */
    private static JSONObject askRefused(Handshake.Caller caller) {
        for (int port : Wire.TCP_PORTS) {
            try (Line.Streams streams = new UsbLine(port).open()) {
                streams.readTimeout(Wire.GREETING_MS);
                try {
                    Handshake.run(streams.in(), streams.out(), caller, port, "control", null);
                } catch (Problem refused) {
                    if (!refused.code.equals("proto_app_old")) continue;
                    Wire.writeJson(streams.out(), Wire.message("update.ask", "rid", 1));
                    Frame answer = Wire.readFrame(streams.in(), "control");
                    if (answer != null) return Wire.readJson(answer.body());
                }
            } catch (IOException closed) {
                // the next port, or nobody
            }
        }
        return Requests.timeout();
    }

    /** {@code why}: what to say when nobody answered; empty when nobody waits for that. */
    private void tried(Pair pair, Found found, String why) {
        trying = false;
        boolean again = tryAgain;
        tryAgain = false;
        if (pair != store.current()) {   // the user paired anew or picked another PC meanwhile
            found.drop();
            again = true;
        } else if (found.reached()) {
            if (machine.searching()) {
                connect(pair, found);
                return;
            }
            found.drop();   // the user left meanwhile
        } else if (!found.code().equals("no_answer")) {
            if (found.code().equals("unknown_phone")) store.invalidate(pair.pc());
            on(Event.REFUSED, found.code());
        } else if (!why.isEmpty()) {
            on(Event.FAILED, why);
        }
        if (again) tryLines(false);
    }

    private void connect(Pair pair, Found found) {
        Line.Streams streams = Objects.requireNonNull(found.streams());
        JSONObject ready = Objects.requireNonNull(found.ready());
        line = Objects.requireNonNull(found.line());
        control = streams;
        pcVersion = ready.optString("pc_version");
        farewell = null;
        visited = true;
        store.update(pair.pc(), ready);
        Log.i(TAG, "connected over " + line.name());
        JSONObject state = ready.optJSONObject("state");
        if (state != null) stateJson = state.toString();
        on(Event.READY, null);
        tellMessage(ready.toString());
        if (overAir()) {
            link.postDelayed(considerCable, CABLE_CHECK_MS);
            Line now = line;
            new Thread(() -> readPackets(now), "opendex-packets").start();
        }
        new Thread(() -> read(streams), "opendex-control").start();
        ping();
    }

    // --- reading ---

    /** The reader's own thread. It knows only its streams: whoever replaces them is not disturbed by its end. */
    private void read(Line.Streams streams) {
        try {
            for (Frame frame = Wire.readFrame(streams.in(), "control"); frame != null;
                    frame = Wire.readFrame(streams.in(), "control")) {
                if (frame.kind() == Wire.IMAGE) onPicture(streams, frame.body());
                if (frame.kind() == Wire.CURSOR) onPointer(Wire.cursor(frame.body()));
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
            if (control != streams) return;
            if (switching) lostMeanwhile = true;
            else on(Event.LOST, null);
        });
    }

    /** A thread of its own. Only the pointer's place comes this way: it is told again before anybody misses it. */
    private void readPackets(Line line) {
        try {
            for (byte[] packet = line.receive(); packet != null; packet = line.receive()) {
                Wire.Cursor cursor = Wire.cursorPacket(packet);
                if (cursor != null) onPointer(cursor);
            }
        } catch (IOException ended) {
            // the reader of `control` notices it too, and says so
        }
    }

    private void onPointer(Wire.Cursor cursor) {
        Consumer<Wire.Cursor> follower = pointer;
        if (follower != null) follower.accept(cursor);
    }

    private void onPicture(Line.Streams streams, byte[] body) throws Problem {
        Wire.Image image = Wire.image(body);
        String path = pictures.store(image, body);
        if (path == null) return;
        String text = Wire.message("image", "slot", image.slot(), "path", path).toString();
        link.post(() -> {
            if (control == streams) tellMessage(text);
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
            case "result" -> requests.answered(message);
            case "bye" -> {
                if (switching && message.optString("reason").equals("replaced")) return;   // by this very phone
                on(Event.BYE, message.optString("reason"));
                String why = machine.reason();
                farewell = "pc_asleep".equals(why) || "pc_off".equals(why) ? why : null;
            }
            case "state" -> {
                stateJson = text;
                tellMessage(text);
            }
            case "sources" -> {
                sources = new Said(text, SystemClock.uptimeMillis());
                tellMessage(text);
            }
            case "tunnel" -> {
                TunnelService.start(app, message);
                if (visiting) {                // that was what the PC wanted
                    link.removeCallbacks(visitOver);
                    link.postDelayed(visitOver, TAKEN_MS);
                }
            }
            case "feel" -> {
                for (Listener listener : listeners) listener.onFeel(message.optString("kind"));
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
        if (!line.datagram(packet, motions.packet(packet, true))) writePacket(packet, motions.packet(packet, false));
    }

    private void writeTouch() {
        Touch next;
        synchronized (touches) {
            next = touches.poll();
        }
        if (next == null) return;   // a newer one has taken its place and is out already
        lastPacket = SystemClock.uptimeMillis();
        writePacket(next.frame(), next.length());
    }

    private void beat() {
        if (!held) return;
        long quiet = SystemClock.uptimeMillis() - lastPacket;
        if (line != null && quiet >= Wire.BEAT_MS) {
            quiet = 0;
            lastPacket = SystemClock.uptimeMillis();
            beats++;
            if (!line.datagram(packet, Wire.beat(packet, true, beats))) writePacket(packet, Wire.beat(packet, false, beats));
        }
        if (held) link.postDelayed(beat, Math.max(1, Wire.BEAT_MS - quiet));
    }

    private void writePacket(byte[] packet, int length) {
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
