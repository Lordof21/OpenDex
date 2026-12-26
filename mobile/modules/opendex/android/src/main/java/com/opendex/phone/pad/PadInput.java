package com.opendex.phone.pad;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.MotionEvent;
import com.opendex.phone.link.Requests;
import com.opendex.phone.link.Wire;
import com.opendex.phone.pad.GestureMachine.Button;
import com.opendex.phone.pad.GestureMachine.State;
import com.opendex.phone.system.Fingers;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * From a touch to a message: samples become millimetres, the gesture machine says what they mean, and this class
 * keeps the running totals and tells the PC. Runs on the UI thread only; JavaScript is not on this way. After the
 * first finger has landed, a sample creates no object.
 */
public final class PadInput implements GestureMachine.Sink, QuickAdjust.Out {
    /** Where a gesture goes. Neither method may wait. */
    public interface Out {
        /** The way since the gesture began, in thousandths of a millimetre; for a zoom, millionths of its logarithm. */
        void sendMotion(int mode, int gesture, long seq, long time, int x, int y);

        void send(JSONObject message);

        /** {@code answer} is called on a thread of the line. */
        void request(JSONObject message, Requests.Answer answer);

        /** While something is held on the PC it must hear from the phone, or it lets go. */
        void holdBeat(boolean on);
    }

    /** Between the fingers and the PC, so that a gesture can be learned without anything happening there. */
    static final class Practice implements Out {
        private final Out out;
        private final BooleanSupplier isOn;

        Practice(Out out, BooleanSupplier isOn) {
            this.out = out;
            this.isOn = isOn;
        }

        @Override
        public void sendMotion(int mode, int gesture, long seq, long time, int x, int y) {
            if (!isOn.getAsBoolean()) out.sendMotion(mode, gesture, seq, time, x, y);
        }

        @Override
        public void send(JSONObject message) {
            if (!isOn.getAsBoolean()) out.send(message);
        }

        @Override
        public void request(JSONObject message, Requests.Answer answer) {
            if (!isOn.getAsBoolean()) out.request(message, answer);
        }

        @Override
        public void holdBeat(boolean on) {
            if (!isOn.getAsBoolean()) out.holdBeat(on);
        }
    }

    /** What the screen around the surface learns. */
    public interface Screen {
        void padButton(String id);

        void padGesture(String name);

        void padNotice(String code);

        /** Two fingers spread by this much. True when the screen enlarges itself, and the PC is not to hear of it. */
        boolean padPinch(double ratio);

        /** Quick adjust, see {@link QuickAdjust.Out#told}. The numbers are only right during the call. */
        void padAdjust(String phase, QuickAdjustMath now);
    }

    /** The view's properties. A gesture keeps the values that it began with, see {@link #settingsChanged}. */
    static final class Settings {
        boolean enabled;
        /** The user learns: everything is recognised and felt, and nothing goes to the PC. See {@link Practice}. */
        boolean practice;
        /** The phone's keyboard is open: a swipe from the side is the system's, and closes it. */
        boolean typing;
        double pointerSpeed = 1;
        double scrollSpeed = 1;
        boolean scrollNatural = true;
        boolean haptics = true;
        boolean linear;
        boolean tapDrag = true;
        boolean dragLock;
        boolean gameMode;
        boolean lens;
        String sideStrip = "off";
        String threeTap = "middle";
        /** JSON list of {@code {id, x, y, w, h}} in dp. */
        String buttons = "";
        /** What two fingers adjust, see {@link QuickAdjust#setTarget}. */
        String adjust = "";
    }

    private static final String TAG = "OpenDeXPad";
    private static final double MM_PER_INCH = 25.4;
    private static final int POINTER = 0;
    private static final int SCROLL = 1;
    private static final int ZOOM = 2;
    private static final int RAW = 3;
    /** A finger that landed just in time is delivered a little later, so its deadline is looked at a little later. */
    private static final long LATE_MS = 8;
    /** The longest that a scroll goes on by itself on the PC. */
    private static final long GLIDE_MS = 3_000;

    final Settings settings = new Settings();

    private final Out out;
    private final Screen screen;
    private final Haptics haptics;
    private final GestureMachine machine = new GestureMachine(this);
    private final QuickAdjust quick = new QuickAdjust(this, this::haptic);
    private final Ballistics ballistics = new Ballistics();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private long ticksAt = -1;

    private double mmPerPixelX;
    private double mmPerPixelY;
    private double pixelsPerDp;
    private int width;
    private int height;
    private Button[] buttons = {};
    private String target = "";                // of `quick`
    private boolean stale = true;              // settings or size changed since the last gesture began

    // What the running gesture took from the settings
    private int pointerMode;
    private double scrollFactor;
    private boolean vibrates;

    // What the PC knows
    /** Shared by every surface of the process: the PC drops a gesture whose number is older than the last one. */
    private static int gesture;
    private boolean open;                      // a gesture has a number
    private boolean told;                      // at least one motion packet of it left
    private boolean moved;                     // the totals changed since the last packet
    private int mode;
    private long seq;
    private double totalX;
    private double totalY;
    private long sampled;
    private long scrolled = -GLIDE_MS;         // when the last scroll ended
    private boolean pressed;
    /** A PC that shows this phone made the touch. Its pointer would move the pad, and the pad its pointer: a circle. */
    private boolean mirrored;
    private boolean noticed;
    private boolean switching;

    public PadInput(DisplayMetrics metrics, Haptics haptics, Out out, Screen screen) {
        this.out = out;
        this.screen = screen;
        this.haptics = haptics;
        measure(metrics);
    }

    /** The view is on another display now, or on the same one with another density. */
    public void measure(DisplayMetrics metrics) {
        stale = true;
        mmPerPixelX = MM_PER_INCH / dpi(metrics.xdpi, metrics.densityDpi);
        mmPerPixelY = MM_PER_INCH / dpi(metrics.ydpi, metrics.densityDpi);
        pixelsPerDp = metrics.density;
    }

    /** The panel's real density, unless the phone reports nonsense: then Android's density bucket. */
    public static double dpi(float real, int bucket) {
        return real > bucket * 0.6 && real < bucket * 1.7 ? real : bucket;
    }

    // --- from the view ---

    /** After one or more fields of {@link #settings} changed. */
    public void settingsChanged() {
        stale = true;
        buttons = parseButtons(settings.buttons);
        if (!target.equals(settings.adjust)) aim();
        if (!settings.enabled) cancel();
    }

    private void aim() {
        target = settings.adjust;
        try {
            quick.setTarget(target, SystemClock.uptimeMillis(), pixelsPerDp * mmPerPixelY);
        } catch (JSONException broken) {
            Log.w(TAG, "what to adjust is not readable, the old one stays");
        }
    }

    public void resized(int width, int height) {
        this.width = width;
        this.height = height;
        stale = true;
    }

    public void onMotion(MotionEvent event) {
        int action = event.getActionMasked();
        int index = event.getActionIndex();
        long time = event.getEventTime();
        switch (action) {
            case MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                if (action == MotionEvent.ACTION_DOWN) {
                    begin();
                    mirrored = !settings.practice && Fingers.areFromAPc(event);   // practice moves no pointer
                    noticed = false;
                    stopGlide(time);
                }
                if (settings.enabled) {
                    machine.down(event.getPointerId(index), event.getX(index) * mmPerPixelX,
                        event.getY(index) * mmPerPixelY, event.getTouchMajor(index) * mmPerPixelX, time);
                }
            }
            case MotionEvent.ACTION_MOVE -> samples(event, time);
            case MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> {
                // The place where a finger lifts is not read: rolling off the glass is not a movement.
                int id = event.getPointerId(index);
                if ((event.getFlags() & MotionEvent.FLAG_CANCELED) != 0) {   // the system saw a palm
                    machine.move(id, 0, 0, Double.MAX_VALUE);
                }
                machine.up(id, time);
            }
            case MotionEvent.ACTION_CANCEL -> {
                machine.forget();
                if (event.getPointerCount() >= 3) screen.padNotice("gesture_taken");
            }
            default -> { }
        }
        settle();
    }

    /** The view is gone, lost the window, or the PC may not be controlled now. */
    public void cancel() {
        machine.cancel();
        settle();
    }

    private void begin() {
        machine.forget();   // a stream that ended without an up
        ballistics.reset();
        if (!stale || machine.state() != State.IDLE) return;
        stale = false;
        double wide = width * mmPerPixelX;
        double high = height * mmPerPixelY;
        machine.configure(new GestureMachine.Config(wide, high, buttons, settings.sideStrip, settings.threeTap,
            settings.tapDrag, settings.dragLock, settings.lens, quick.forGesture(wide, high)));
        ballistics.pointerSpeed = settings.pointerSpeed;
        ballistics.linear = settings.linear;
        pointerMode = settings.gameMode ? RAW : POINTER;
        scrollFactor = settings.scrollNatural ? settings.scrollSpeed : -settings.scrollSpeed;
        vibrates = settings.haptics;
    }

    private void samples(MotionEvent event, long time) {
        int fingers = event.getPointerCount();
        if (machine.fingers() == 0) {
            if (!settings.enabled) return;
            // The finger landed before the PC was there. The gesture begins where it is now.
            begin();
            for (int i = 0; i < fingers; i++) {
                machine.down(event.getPointerId(i), event.getX(i) * mmPerPixelX, event.getY(i) * mmPerPixelY,
                    event.getTouchMajor(i) * mmPerPixelX, time);
            }
            return;
        }
        for (int past = 0, all = event.getHistorySize(); past < all; past++) {
            for (int i = 0; i < fingers; i++) {
                machine.move(event.getPointerId(i), event.getHistoricalX(i, past) * mmPerPixelX,
                    event.getHistoricalY(i, past) * mmPerPixelY, event.getHistoricalTouchMajor(i, past) * mmPerPixelX);
            }
            sampled = event.getHistoricalEventTime(past);
            machine.moved(sampled);
        }
        for (int i = 0; i < fingers; i++) {
            machine.move(event.getPointerId(i), event.getX(i) * mmPerPixelX, event.getY(i) * mmPerPixelY,
                event.getTouchMajor(i) * mmPerPixelX);
        }
        sampled = time;
        machine.moved(time);
    }

    // --- time ---

    private void tick() {
        ticksAt = -1;
        sampled = SystemClock.uptimeMillis();
        machine.tick(sampled);
        settle();
    }

    /** Once per event: at most one packet for all of its samples, and the next deadline. */
    private void settle() {
        if (moved) {
            moved = false;
            told = true;
            out.sendMotion(mode, gesture, seq++, sampled, (int) Math.round(totalX), (int) Math.round(totalY));
        }
        long next = machine.nextDeadline();
        if (next != -1 && machine.state() != State.DRAG && machine.state() != State.ADJUST) next += LATE_MS;
        if (next == ticksAt) return;
        if (ticksAt != -1) handler.removeCallbacks(tick);
        if (next != -1) handler.postAtTime(tick, next);
        ticksAt = next;
    }

    // --- what the fingers mean ---

    /** Whether the PC must not hear of it. The buttons and quick adjust move no pointer, so they go on working. */
    private boolean isCircle() {
        if (mirrored && !noticed) {
            noticed = true;
            screen.padNotice("mirrored");
        }
        return mirrored;
    }

    /** A new number for a new gesture, and for a new kind of motion inside one. */
    private void need(int wanted) {
        if (open && mode == wanted) return;
        if (open) end();
        open = true;
        told = false;
        mode = wanted;
        gesture = gesture + 1 & 0xFFFF;
        seq = 0;
        totalX = totalY = 0;
        if (wanted == ZOOM) beat();
    }

    /** After a scroll the PC may still be gliding, and a finger on the glass stops it: a new gesture without a way. */
    private void stopGlide(long time) {
        if (time - scrolled < GLIDE_MS && settings.enabled) {
            gesture = gesture + 1 & 0xFFFF;
            out.sendMotion(SCROLL, gesture, 0, time, 0, 0);
        }
        scrolled = -GLIDE_MS;
    }

    @Override
    public void pointer(double dx, double dy, long dt) {
        if (isCircle()) return;
        need(pointerMode);
        if (mode == RAW) {
            add(dx, dy);
        } else {
            ballistics.apply(dx, dy, dt);
            add(ballistics.x, ballistics.y);
        }
    }

    @Override
    public void rewind() {
        if (!open) return;
        totalX = totalY = 0;
        moved = false;   // the press that follows carries the totals
    }

    @Override
    public void scroll(double dx, double dy) {
        if (isCircle()) return;
        need(SCROLL);
        add(dx * scrollFactor, dy * scrollFactor);
    }

    @Override
    public void pinch(double ratio) {
        if (screen.padPinch(ratio) || isCircle()) return;
        need(ZOOM);
        totalX += Math.log(ratio) * 1_000_000;
        moved = true;
    }

    private void add(double mmX, double mmY) {
        totalX += mmX * 1_000;
        totalY += mmY * 1_000;
        moved = true;
    }

    @Override
    public void press(String button, boolean down) {
        if ((down || !pressed) && isCircle()) return;   // what a real finger holds is still released
        need(pointerMode);
        pressed = down;
        beat();
        out.send(withPlace(Wire.message("press", "b", button, "down", down)));
    }

    @Override
    public void end() {
        if (!open) return;
        open = false;
        if (told || moved) out.send(withPlace(Wire.message("end", "mode", mode)));
        moved = false;
        if (mode == SCROLL) scrolled = sampled;
        if (mode == ZOOM) beat();
    }

    /** The totals travel with the message, so a packet that got lost on the way is made up for before it counts. */
    private JSONObject withPlace(JSONObject message) {
        moved = false;
        try {
            return message.put("g", gesture).put("s", seq++).put("x", Math.round(totalX)).put("y", Math.round(totalY));
        } catch (JSONException impossible) {   // the names are constant and the numbers whole
            throw new IllegalStateException(impossible);
        }
    }

    @Override
    public void swipe(int fingers, String direction) {
        if (isCircle()) return;
        out.send(Wire.message("swipe", "fingers", fingers, "dir", direction));
    }

    @Override
    public void switcher(String phase, int step) {
        if (isCircle()) return;
        switching = phase.equals("start") || phase.equals("step");   // the PC holds Alt until the end
        beat();
        out.send(phase.equals("step")
            ? Wire.message("switcher", "phase", phase, "n", step)
            : Wire.message("switcher", "phase", phase));
    }

    private void beat() {
        out.holdBeat(pressed || switching || open && mode == ZOOM);   // for a zoom the PC holds Ctrl
    }

    @Override
    public void tapFour() {
        if (isCircle()) return;
        out.send(Wire.message("launcher"));
    }

    @Override
    public void key(String key, String modifier) {
        if (isCircle()) return;
        out.send(Wire.message("key", "key", key, "mods", new JSONArray().put(modifier)));
    }

    @Override
    public void button(String id) {
        screen.padButton(id);
    }

    @Override
    public void lens(boolean open) {
        if (mirrored) return;
        screen.padGesture(open ? "lens_start" : "lens_end");
    }

    @Override
    public void haptic(String kind) {
        if (vibrates) haptics.play(kind);
    }

    @Override
    public void gesture(String name) {
        if (mirrored && !name.startsWith("adjust") && !name.equals("button")) return;
        screen.padGesture(name);
    }

    // --- quick adjust ---

    @Override
    public void send(JSONObject message) {
        out.send(message);
    }

    @Override
    public void ask(JSONObject message) {
        out.request(message, result -> {
            if (!result.optBoolean("ok")) handler.post(() -> screen.padNotice(result.optString("code", "timeout")));
        });
    }

    @Override
    public void told(String phase, QuickAdjustMath now) {
        screen.padAdjust(phase, now);
    }

    // --- buttons ---

    private Button[] parseButtons(String json) {
        if (json.isEmpty()) return new Button[0];
        try {
            JSONArray list = new JSONArray(json);
            Button[] parsed = new Button[list.length()];
            for (int i = 0; i < parsed.length; i++) {
                JSONObject one = list.getJSONObject(i);
                parsed[i] = new Button(one.getString("id"),
                    one.getDouble("x") * pixelsPerDp * mmPerPixelX, one.getDouble("y") * pixelsPerDp * mmPerPixelY,
                    one.getDouble("w") * pixelsPerDp * mmPerPixelX, one.getDouble("h") * pixelsPerDp * mmPerPixelY);
            }
            return parsed;
        } catch (JSONException broken) {
            Log.w(TAG, "button areas are not readable, the old ones stay");
            return buttons;
        }
    }
}
