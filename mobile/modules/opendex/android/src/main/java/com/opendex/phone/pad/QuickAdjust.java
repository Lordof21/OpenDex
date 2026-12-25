package com.opendex.phone.pad;

import androidx.annotation.Nullable;
import com.opendex.phone.link.VolumeMessage;
import com.opendex.phone.link.Wire;
import com.opendex.phone.pad.QuickAdjustMath.End;
import com.opendex.phone.pad.QuickAdjustMath.Kind;
import com.opendex.phone.pad.QuickAdjustMath.Surface;
import com.opendex.phone.pad.QuickAdjustMath.Target;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Quick adjust while it is open: takes the fingers from the gesture machine, lets QuickAdjustMath do the sums, and
 * tells the PC and the readout. Like those two it knows no Android class and no clock of its own.
 */
final class QuickAdjust implements GestureMachine.Adjust {
    interface Out {
        /** To the PC, without an answer. */
        void send(JSONObject message);

        /** To the PC, whose "no" the screen shows. */
        void ask(JSONObject message);

        /** To the readout: {@code start}, {@code move}, {@code cancel_in}, {@code cancel_out}, {@code source},
         * {@code refused}, and at the end {@code end}, or {@code nothing} when all stays as it was. */
        void told(String phase, QuickAdjustMath now);

        void gesture(String name);
    }

    static final long SEND_MS = 50;            // 20 levels a second at most
    static final long FRAME_MS = 8;            // the readout: no more than the fastest screen shows

    private static final long NEVER = -1;

    private record Opened(String source, Target target, double floor) {}

    private final Out out;
    private final QuickAdjustMath math;
    @Nullable private Opened next;             // what the screen has named last
    @Nullable private Opened now;              // what the running gesture began with
    private Surface surface = new Surface(0, 0, 0);

    private boolean isRunning;
    private int level;                         // the last one that the fingers have reached
    private boolean owed;                      // it has not left yet
    private long sent;
    private boolean stale;                     // the readout shows something older
    private double toldValue;
    private int toldStage;
    private int toldEdge;
    private long told;

    QuickAdjust(Out out, Consumer<String> feel) {
        this.out = out;
        math = new QuickAdjustMath(feel);
    }

    /**
     * {@code {kind, src, level, pos, len, playing, source, count, floor}}, or an empty text while it is closed.
     * {@code pos} is right at {@code time}, and {@code floor} is a length in dp.
     */
    void setTarget(String json, long time, double mmPerDp) throws JSONException {
        if (json.isEmpty()) {
            next = null;
            return;
        }
        JSONObject one = new JSONObject(json);
        Kind kind = switch (one.getString("kind")) {
            case "volume" -> Kind.VOLUME;
            case "arrows" -> Kind.ARROWS;
            default -> Kind.VIDEO;
        };
        Target target = new Target(kind, one.optDouble("level", -1), one.optDouble("pos", -1), one.optDouble("len", -1),
            one.optBoolean("playing"), time, one.optInt("source"), one.optInt("count"));
        next = new Opened(one.getString("src"), target, one.getDouble("floor") * mmPerDp);
    }

    /** Between two gestures. Null while it is closed. */
    @Nullable
    QuickAdjust forGesture(double width, double height) {
        now = next;
        if (now == null) return null;
        surface = new Surface(width, height, now.floor());
        return this;
    }

    // --- one finger beside the readout ---

    @Override
    public boolean isSourceArea(double x, double y) {
        return now != null && QuickAdjustMath.isSourceArea(surface, now.target().count(), x, y);
    }

    @Override
    public void one(double y) {
        math.sourceBegin(now.target(), y);
    }

    @Override
    public void oneMoved(double y) {
        if (!math.sourceMove(y)) return;
        out.told("source", math);
        out.gesture("adjust_source");
    }

    // --- two fingers ---

    @Override
    public void two(double x1, double y1, double x2, double y2, long time) {
        isRunning = math.begin(now.target(), surface, x1, y1, x2, y2, time);
        level = (int) now.target().level();
        owed = false;
        sent = time - SEND_MS;
        tell(isRunning ? "start" : "refused", time);
    }

    @Override
    public void twoMoved(double x1, double y1, double x2, double y2, long time) {
        if (isRunning) changed(math.move(x1, y1, x2, y2, time), time);
    }

    private void changed(String phase, long time) {
        if (math.kind() == Kind.VOLUME && (int) math.value != level) {
            level = (int) math.value;
            owed = true;
        }
        if (math.stage != toldStage) out.gesture("adjust_stage");
        if (math.edge != 0 && toldEdge == 0) out.gesture("adjust_edge");
        stale |= math.value != toldValue || math.stage != toldStage || math.edge != toldEdge;
        if (phase.equals("move")) flush(time);
        else tell(phase, time);
    }

    private void flush(long time) {
        if (owed && time - sent >= SEND_MS) {
            owed = false;
            sent = time;
            out.send(VolumeMessage.of(now.source(), level, false));
        }
        if (stale && time - told >= FRAME_MS) tell("move", time);
    }

    private void tell(String phase, long time) {
        stale = false;
        told = time;
        toldValue = math.value;
        toldStage = math.stage;
        toldEdge = math.edge;
        out.told(phase, math);
    }

    @Override
    public void lifted(long time) {
        if (!isRunning) return;
        isRunning = false;
        End end = math.release();
        switch (end) {
            case SET -> {
                out.send(VolumeMessage.of(now.source(), level, true));
                out.gesture("adjust_volume");
            }
            case SEEK -> out.ask(Wire.message("seek", "src", now.source(), "to", Math.round(math.value)));
            case ARROWS -> out.ask(Wire.message("arrows", "src", now.source(), "n", (int) math.value));
            case NONE -> {
                if (math.isOut) out.gesture("adjust_cancel");
            }
        }
        if (end == End.SEEK || end == End.ARROWS) out.gesture("adjust_video");
        tell(end == End.NONE ? "nothing" : "end", time);
    }

    /** The touch was taken away. What was heard already is kept, and a video stays where it is. */
    @Override
    public void dropped() {
        if (!isRunning) return;
        isRunning = false;
        boolean isKept = math.kind() == Kind.VOLUME && math.release() == End.SET;
        if (isKept) out.send(VolumeMessage.of(now.source(), level, true));
        tell(isKept ? "end" : "nothing", told);
    }

    // --- time ---

    @Override
    public long nextDeadline() {
        if (!isRunning) return NEVER;
        long due = math.nextDeadline();
        if (owed) due = sooner(due, sent + SEND_MS);
        return stale ? sooner(due, told + FRAME_MS) : due;
    }

    private static long sooner(long one, long other) {
        return one == NEVER ? other : Math.min(one, other);
    }

    @Override
    public void tick(long time) {
        if (!isRunning) return;
        if (math.tick(time)) changed("move", time);
        else flush(time);
    }
}
