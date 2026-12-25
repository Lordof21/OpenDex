package com.opendex.phone.pad;

import androidx.annotation.Nullable;
import java.util.function.Consumer;

/**
 * Quick adjust: what two fingers do to a level, or to the place in a video. Lengths are millimetres from the upper
 * left corner, times are milliseconds. No Android class and no clock, so QuickAdjustMathTest can play every situation;
 * and no object for a moving finger: the results are the public fields.
 *
 * <p>A video is wound with three stages. Slow or fast says how far within a stage; a finger further up is a coarser
 * stage, one further down a finer one. What has been gathered stays when the stage changes.
 */
final class QuickAdjustMath {
    enum Kind { VOLUME, VIDEO, ARROWS }

    enum End { NONE, SET, SEEK, ARROWS }

    /**
     * What is adjusted. {@code level} is 0 to 100; {@code pos} was right at {@code since}, and {@code len} is the
     * video's length. -1 where nobody knows. {@code source} is its row in the list that a finger can go through.
     */
    record Target(Kind kind, double level, double pos, double len, boolean playing, long since, int source) {}

    /** Where the list of the sources is drawn, from the first row down. */
    record Rows(double left, double right, double[] tops, double[] bottoms) {
        int count() {
            return tops.length;
        }
    }

    /** {@code floor}: above the system's area at the bottom. */
    record Surface(double width, double height, double floor) {
        boolean upright() {
            return height >= width;
        }
    }

    // Where the readout is. The hand never covers it.
    static final int FULL = 0;                 // 22 to 46 mm
    static final int LINE = 1;                 // one line, 12 to 20
    static final int SIDE = 2;                 // one line on a phone that lies on its side, 4 to 12
    static final int LOW = 3;                  // 38 to 62, below the way out

    // The stages
    static final int FINE = 0;
    static final int NORMAL = 1;
    static final int COARSE = 2;

    private static final double FULL_FROM = 68;
    private static final double LINE_FROM = 42;
    private static final double SIDE_FROM = 34;

    private static final double LEVEL_MM = 1.5;
    private static final double LEVEL_STEP = 2;
    private static final double START_MM = 5;  // sideways, before a video moves
    private static final double ARROW_MM = 5;
    private static final int MOST_ARROWS = 12;

    private static final double STAGE_MM = 12;
    private static final double STAGE_BACK_MM = 8;
    private static final double STAGE_LEAST_MM = 3;
    private static final double SWIPE_MM = 60;
    private static final double SLOW = 30;     // mm/s
    private static final double FAST = 200;
    private static final double ZERO_MM = 2;

    private static final double EDGE_MM = 6;
    private static final double EDGE_OUT_MM = 9;
    private static final double EDGE_AWAY_MM = 10;
    private static final long EDGE_WAIT_MS = 250;
    private static final long EDGE_STEP_MS = 16;
    private static final double EDGE_SWIPE_MS = 2_000;
    private static final double EDGE_GROWS_MS = 3_000;

    private static final double OUT_WIDTH = 28;
    private static final double OUT_HEIGHT = 14;
    private static final double OUT_HEIGHT_SIDE = 10;
    private static final double OUT_SEEN = 8;
    private static final double OUT_TOP = 28;  // the middle of the way out
    private static final double OUT_TOP_SIDE = 19;
    private static final double OUT_NEAR_MM = 20;
    private static final double OUT_MARGIN_MM = 3;
    private static final double OUT_BELOW_MM = 30;        // below the fingers: near, and never by accident

    private static final double SOURCE_STAY_MM = 0.8;

    private static final double NOWHERE = -1;
    private static final long NEVER = -1;

    /** In percent, milliseconds of the video or steps: what it is now, and by how much it has changed. */
    double value;
    double delta;
    int stage;
    /** -1 or 1 while a finger that rests at this border winds on, else 0. */
    int edge;
    int placement;
    /** How far down the middle of the way out is; it is always in the middle of the width. -1 without one. */
    double out;
    boolean isOut;                             // a finger is on the way out: lifting it there changes nothing
    int source;

    private final Consumer<String> feel;       // `tick` is soft, `start` is clear
    private Target target;
    private Surface surface;
    private double startX;
    private double startY;
    private double lastX;
    private double lastY;
    private long last;
    private boolean started;
    private boolean upwards;                   // a level: which way counts
    private double raw;                        // what the fingers have gathered, before it is rounded or held at zero
    private double base;                       // the value that it is added to
    private double speed;
    private double stageUp;
    private double stageDown;
    private double outX;
    private boolean leftArmed;
    private boolean rightArmed;
    private int side;                          // the border where a finger rests, before and while it winds
    private long sideSince;
    private long ticked;
    private Rows rows;

    QuickAdjustMath(Consumer<String> feel) {
        this.feel = feel;
    }

    Kind kind() {
        return target.kind();
    }

    /** What one swipe of 60 mm is worth in a stage, in seconds, for the slowest or the fastest finger. */
    static double swipeRange(int stage, double seconds, boolean fastest) {
        double least = switch (stage) {
            case FINE -> fastest ? 15 : 5;
            case NORMAL -> fastest ? 40 : 20;
            default -> fastest ? 90 : 45;
        };
        if (seconds < 0) return least;         // a length that nobody knows
        if (stage != FINE) {
            double share = (stage == NORMAL ? 0.05 : 0.15) * (fastest ? 2 : 1);
            double most = (stage == NORMAL ? 180 : fastest ? 900 : 600) * (fastest ? 2 : 1);
            least = Math.min(most, Math.max(least, share * seconds));
        }
        return seconds < 90 ? least * seconds / 90 : least;
    }

    // --- two fingers ---

    /** False: here, or with this source, nothing can be adjusted. */
    boolean begin(Target target, Surface surface, double x1, double y1, double x2, double y2, long time) {
        this.target = target;
        this.surface = surface;
        startX = lastX = (x1 + x2) / 2;
        startY = lastY = (y1 + y2) / 2;
        last = ticked = time;
        started = isOut = false;
        side = edge = 0;
        speed = raw = delta = 0;
        stage = NORMAL;
        source = target.source();
        out = NOWHERE;
        value = target.kind() == Kind.VOLUME ? target.level() : target.kind() == Kind.VIDEO ? target.pos() : 0;
        if (value < 0 || startY < (surface.upright() ? LINE_FROM : SIDE_FROM)) return false;

        placement = !surface.upright() ? SIDE : startY >= FULL_FROM ? FULL : LINE;
        if (target.kind() != Kind.VOLUME) placeOut();
        stageUp = boundary(startY);
        stageDown = boundary(surface.height() - startY);
        leftArmed = Math.min(x1, x2) > EDGE_MM;
        rightArmed = Math.max(x1, x2) < surface.width() - EDGE_MM;
        return true;
    }

    private void placeOut() {
        outX = surface.width() / 2;
        out = Math.min(surface.floor() - OUT_SEEN / 2, startY + OUT_BELOW_MM);
        if (distanceToOut(startX, startY) >= OUT_NEAR_MM) return;
        out = surface.upright() ? OUT_TOP : OUT_TOP_SIDE;
        if (placement == FULL) placement = LOW;
    }

    private double distanceToOut(double x, double y) {
        double height = surface.upright() ? OUT_HEIGHT : OUT_HEIGHT_SIDE;
        // A finger that came from above and went too far down is still on it.
        double past = out > startY ? out - y : Math.abs(y - out);
        return Math.hypot(Math.max(0, Math.abs(x - outX) - OUT_WIDTH / 2), Math.max(0, past - height / 2));
    }

    /** How far away from its first line a finger changes the stage, where the glass has room for it. */
    private static double boundary(double room) {
        return room > STAGE_MM ? STAGE_MM : Math.max(STAGE_LEAST_MM, room - 1);
    }

    /** Returns {@code move}, {@code cancel_in} or {@code cancel_out}. */
    String move(double x1, double y1, double x2, double y2, long time) {
        tick(time);
        double x = (x1 + x2) / 2;
        double y = (y1 + y2) / 2;
        long dt = time - last;
        switch (target.kind()) {
            case VOLUME -> level(x, y);
            case ARROWS -> arrows(x);
            case VIDEO -> {
                speed = Ballistics.follow(speed, Math.abs(x - lastX), dt);
                chooseStage(startY - y);
                wind(x, time);
            }
        }
        double way = x - lastX;
        lastX = x;
        lastY = y;
        last = time;
        String what = atOut(x1, y1, x2, y2);
        if (target.kind() == Kind.VIDEO) atEdge(Math.min(x1, x2), Math.max(x1, x2), way, time);
        return what;
    }

    private String atOut(double x1, double y1, double x2, double y2) {
        if (out == NOWHERE) return "move";
        double away = Math.min(distanceToOut(x1, y1), distanceToOut(x2, y2));
        boolean now = isOut ? away <= OUT_MARGIN_MM : away == 0;
        if (now == isOut) return "move";
        isOut = now;
        if (isOut) feel.accept("start");
        return isOut ? "cancel_in" : "cancel_out";
    }

    private void level(double x, double y) {
        if (!started) {
            double dx = Math.abs(x - startX);
            double dy = Math.abs(y - startY);
            if (Math.max(dx, dy) < LEVEL_MM) return;
            started = true;
            upwards = dy > dx;
            base = raw = target.level();
            // From here on only this axis counts, the way up to here included.
            lastX = startX;
            lastY = startY;
        }
        double way = upwards ? lastY - y : x - lastX;
        // Held at the ends, so that the way back counts at once.
        raw = Math.min(100, Math.max(0, raw + way / LEVEL_MM * LEVEL_STEP));
        double before = value;
        boolean atEnd = raw == 0 || raw == 100;
        value = atEnd ? raw : base + LEVEL_STEP * (int) ((raw - base) / LEVEL_STEP + Math.signum(raw - base) * 1e-9);
        delta = value - base;
        if (value == before) return;
        if (atEnd || Math.floor(value / 10) != Math.floor(before / 10)) feel.accept("tick");
    }

    private void arrows(double x) {
        raw = Math.min(MOST_ARROWS, Math.max(-MOST_ARROWS, raw + (x - lastX) / ARROW_MM));
        double before = value;
        value = delta = (int) (raw + Math.signum(raw) * 1e-9);
        started = true;
        if (value != before) feel.accept("tick");
    }

    private void chooseStage(double above) {
        int before = stage;
        double up = stage == COARSE ? stageUp * STAGE_BACK_MM / STAGE_MM : stageUp;
        double down = stage == FINE ? stageDown * STAGE_BACK_MM / STAGE_MM : stageDown;
        stage = above > up ? COARSE : -above > down ? FINE : NORMAL;
        if (stage != before && started) feel.accept("start");
    }

    private void wind(double x, long time) {
        if (!started) {
            if (Math.abs(x - startX) < START_MM) return;
            started = true;                    // the way up to here is not counted
            base = target.pos();
            if (target.playing()) base += time - target.since();
            if (target.len() >= 0) base = Math.min(base, target.len());
            value = base;
            return;
        }
        gather((x - lastX) * perMillimetre(stage, Ballistics.between(speed, SLOW, FAST)));
    }

    /** Milliseconds of the video for one millimetre of the finger; {@code share}: from the slowest to the fastest. */
    private double perMillimetre(int stage, double share) {
        double seconds = target.len() < 0 ? -1 : target.len() / 1_000;
        double least = swipeRange(stage, seconds, false);
        return (least + (swipeRange(stage, seconds, true) - least) * share) * 1_000 / SWIPE_MM;
    }

    private void gather(double ms) {
        double before = delta;
        double wanted = raw + ms;
        double most = target.len() < 0 ? Double.MAX_VALUE : target.len() - base;
        raw = Math.min(most, Math.max(-base, wanted));
        // Close to where it began it stays there: "back to the start" needs no steady hand.
        delta = Math.abs(raw) < perMillimetre(stage, 0) * ZERO_MM ? 0 : raw;
        value = base + delta;
        boolean hitsEnd = raw != wanted && delta != before;
        if (hitsEnd || before != 0 && (delta == 0 || Math.signum(delta) != Math.signum(before))) feel.accept("tick");
    }

    // --- resting at the border ---

    private void atEdge(double least, double most, double way, long time) {
        leftArmed |= least >= EDGE_AWAY_MM;
        rightArmed |= most <= surface.width() - EDGE_AWAY_MM;
        int now = 0;
        if (started && !isOut) {
            boolean isLeft = leftArmed && least <= (side < 0 ? EDGE_OUT_MM : EDGE_MM);
            boolean isRight = rightArmed && most >= surface.width() - (side > 0 ? EDGE_OUT_MM : EDGE_MM);
            now = isLeft && isRight ? (way < 0 ? -1 : way > 0 ? 1 : side) : isLeft ? -1 : isRight ? 1 : 0;
        }
        if (now == side) return;
        side = now;
        sideSince = time;
        edge = 0;
    }

    /** When {@link #tick} has something to do, or -1. */
    long nextDeadline() {
        if (side == 0) return NEVER;
        return edge == 0 ? sideSince + EDGE_WAIT_MS : ticked + EDGE_STEP_MS;
    }

    /** True when the value may have changed. */
    boolean tick(long time) {
        long due = nextDeadline();
        if (due == NEVER || time < due) return false;
        if (edge == 0) {
            edge = side;
            ticked = due;
            feel.accept("start");
        }
        double grown = Math.min(1, (ticked - sideSince - EDGE_WAIT_MS) / EDGE_GROWS_MS);
        gather(edge * perMillimetre(stage, grown) * SWIPE_MM / EDGE_SWIPE_MS * (time - ticked));
        ticked = time;
        return true;
    }

    /** The first of the two fingers has lifted. {@link #value} is what to set, or the place to go to. */
    End release() {
        side = edge = 0;
        if (isOut || !started) return End.NONE;
        return switch (target.kind()) {
            case VOLUME -> End.SET;
            case ARROWS -> value == 0 ? End.NONE : End.ARROWS;
            case VIDEO -> delta == 0 ? End.NONE : End.SEEK;
        };
    }

    // --- one finger on the list: another source ---

    /** {@code null} for {@code rows}: nothing is there to choose from. */
    static boolean isSourceArea(@Nullable Rows rows, double x, double y) {
        return rows != null && x >= rows.left() && x <= rows.right()
            && y >= rows.tops()[0] && y <= rows.bottoms()[rows.count() - 1];
    }

    void sourceBegin(Target target, Rows rows, double y) {
        this.target = target;
        this.rows = rows;
        source = nearest(y);
    }

    /** True when it is another one now. The list has two ends, and past them the last one stays. */
    boolean sourceMove(double y) {
        // A finger is never quite still, so a row holds it a little past its border.
        if (y >= rows.tops()[source] - SOURCE_STAY_MM && y <= rows.bottoms()[source] + SOURCE_STAY_MM) return false;
        int now = nearest(y);
        if (now == source) return false;
        source = now;
        feel.accept("tick");
        return true;
    }

    private int nearest(double y) {
        int best = 0;
        for (int i = 1; i < rows.count(); i++) if (away(i, y) < away(best, y)) best = i;
        return best;
    }

    private double away(int row, double y) {
        return Math.max(0, Math.max(rows.tops()[row] - y, y - rows.bottoms()[row]));
    }
}
