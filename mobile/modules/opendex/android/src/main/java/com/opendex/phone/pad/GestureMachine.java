package com.opendex.phone.pad;

import androidx.annotation.Nullable;

/**
 * Turns fingers into meaning. Lengths are millimetres, times are milliseconds of the samples themselves; no Android
 * class and no clock, so GestureMachineTest can play every situation. After a down, an up or a whole sample the caller
 * asks {@link #nextDeadline} and calls {@link #tick} then.
 *
 * <p>One rule stands above the table of states: whatever path leaves a gesture, a button that was pressed is released
 * and a lens that was opened is closed.
 */
final class GestureMachine {
    enum State {
        IDLE, ONE, MOVE, TAP_HELD, DRAG_READY, DRAG, DRAG_LIFTED, TWO, SCROLL, PINCH, THREE, SWITCH, FOUR, ADJUST, SOURCE,
        DEAD
    }

    /** What the fingers mean. Called on the thread that brings the samples. */
    interface Sink {
        void pointer(double dx, double dy, long dt);

        /** The finger only tapped: what it moved the pointer on the way is taken back. */
        void rewind();

        void scroll(double dx, double dy);

        void pinch(double ratio);

        void press(String button, boolean down);

        /** The running gesture is over. Without one, nothing. */
        void end();

        void swipe(int fingers, String direction);

        void switcher(String phase, int step);

        void tapFour();

        void key(String key, String modifier);

        void button(String id);

        /** A finger rests to look closer at what the pointer is on; it may go on moving the pointer. */
        void lens(boolean open);

        void haptic(String kind);

        /** The gesture's name, once it is known. */
        void gesture(String name);
    }

    /** Quick adjust, while it is open: every finger belongs to it. One that lands on its readout goes through the
     * sources, any other one or two adjust, and a tap or a
     * swipe from the side closes it. */
    interface Adjust {
        boolean isSourceArea(double x, double y);

        void one(double y, long time);

        void oneMoved(double y);

        /** With one finger both are the same. */
        void two(double x1, double y1, double x2, double y2, long time);

        void twoMoved(double x1, double y1, double x2, double y2, long time);

        /** The first of its fingers is up. */
        void lifted(long time);

        void dropped();

        long nextDeadline();

        void tick(long time);
    }

    /** An area in which a resting finger is a button. */
    record Button(String id, double x, double y, double w, double h) {
        boolean holds(double px, double py) {
            return px >= x && px < x + w && py >= y && py < y + h;
        }
    }

    record Config(
        double width, double height, Button[] buttons,
        String sideStrip, String threeTap, boolean tapDrag, boolean dragLock, boolean lens,
        @Nullable Adjust adjust) {}

    static final long TAP_MS = 240;
    static final double TAP_MM = 2;
    static final double START_MM = 0.8;        // a finger that has only landed trembles less than this
    static final long HOLD_MS = 180;
    static final long LIFT_MS = 400;
    static final double PUSH_EDGE_MM = 5;      // a fingertip's centre hardly gets closer to the end of the glass than 3
    static final double PUSH_LEAVE_MM = 8;
    static final double PUSH_BACK_MM = 1;      // a resting finger trembles less than this
    // mm per ms, and the pointer's curve comes on top: about 450 and 1200 pixels a second. Faster, nobody can stop at a place.
    static final double PUSH_SLOWEST = 0.05;
    static final double PUSH_FASTEST = 0.1;
    static final long PUSH_STEP_MS = 8;
    static final double PALM_MM = 15;
    static final double PALM_EDGE_MM = 4;
    static final double SCROLL_MM = 1;          // the fingers go together; as far as FAR_SCROLL_MM they need not
    static final double FAR_SCROLL_MM = 1.5;
    static final double SLOW_SCROLL_MM = 0.6;  // of fingers that lie there too long for a tap: nothing else they could mean
    static final double PINCH_MM = 3;
    static final double SWIPE_MM = 8;
    static final double MANY_MM = 5;           // three or four fingers can mean nothing but a swipe
    static final double SWITCH_START_MM = 3;   // the windows show at once, as on a laptop
    static final double SWITCH_MM = 7;         // from one window to the next; three fingers have some 40 mm of a phone to go
    static final double SWITCH_EDGE_MM = 7;
    static final long SWITCH_WAIT_MS = 350;    // at the edge the windows go on by themselves: first after this,
    static final long SWITCH_STEP_MS = 280;    // then at a pace that one can follow and stop at
    static final long JOIN_MS = 100;           // a further finger of the same hand lands within this
    static final double BUTTON_MM = 3;
    static final double STRIP_MM = 12;
    static final long LENS_MS = 500;
    static final double LENS_MM = 1;

    private static final int MOST = 10;
    private static final long NEVER = -1;

    private final Sink sink;
    private Config config = new Config(0, 0, new Button[0], "off", "none", true, false, false, null);

    private State state = State.IDLE;
    private long deadline = NEVER;
    private String pressed;                    // the button that is down on the PC, or null

    // Fingers on the glass. The first `count` entries are used; `counts` is false for a palm and for a late finger.
    private int count;
    private final int[] ids = new int[MOST];
    private final double[] xs = new double[MOST];
    private final double[] ys = new double[MOST];
    private final double[] fromX = new double[MOST];
    private final double[] fromY = new double[MOST];
    private final boolean[] counts = new boolean[MOST];

    // The gesture
    private long since;                        // when its first finger landed
    private long joined;                       // when its last finger landed
    private double travel;                     // farthest any of its fingers got from where it landed
    private boolean edge;                      // began where a palm usually rests
    private boolean strip;
    private boolean named;                     // a move told its name
    private Button button;
    private boolean looking;                   // through the lens
    private boolean fresh;                     // DRAG began with a second tap and not after a lift
    private double pushX;                      // -1, 0 or 1: a drag leans against this edge
    private double pushY;
    private double outX;                       // the nearest the finger got to that edge
    private double outY;
    private double pushSpeed;
    private double dragSpeed;                  // of the dragging finger, smoothed, in mm per second
    private double owedX;                      // its own way while the drag pushes: told together with the push
    private double owedY;
    private double anchorX;                    // centre of the fingers when their number last changed
    private double anchorY;
    private double anchorSpan;
    private double centreX;                    // centre and spread at the last sample
    private double centreY;
    private double span;
    private long last;                         // time of the last sample
    private int first;                         // the two fingers of ADJUST
    private int other;

    GestureMachine(Sink sink) {
        this.sink = sink;
    }

    State state() {
        return state;
    }

    int fingers() {
        return count;
    }

    /** Only between gestures: a running one keeps the settings that it began with. */
    void configure(Config next) {
        if (state == State.IDLE) config = next;
    }

    // --- samples ---

    void down(int id, double x, double y, double size, long time) {
        tick(time);
        if (count == MOST) return;
        int at = count++;
        ids[at] = id;
        xs[at] = fromX[at] = x;
        ys[at] = fromY[at] = y;
        boolean palm = size > PALM_MM;
        counts[at] = !palm;

        if (count >= 5) {
            abandon(State.DEAD);
            return;
        }
        if (palm) {
            if (count == 1) abandon(State.DEAD);
            return;
        }
        switch (state) {
            case IDLE -> begin(x, y, time);
            case TAP_HELD -> {
                if (buttonAt(x, y) == null && !isSourceArea(x, y)) {
                    enter(State.DRAG_READY, time + TAP_MS);
                    since = time;
                    travel = 0;
                } else {   // a tap, and then quickly a button: not a double click
                    release();
                    begin(x, y, time);
                }
            }
            case DRAG_LIFTED -> {
                enter(State.DRAG, NEVER);
                fresh = false;
                since = time;
                travel = 0;
                standFree();
            }
            case ONE, MOVE -> second(time);
            case TWO, SCROLL -> {
                if (counted() == 2) {   // until now one finger scrolled, in the strip
                    second(time);
                } else if (counted() == 3 && time - joined <= JOIN_MS) {
                    sink.end();
                    enter(State.THREE, NEVER);
                } else {
                    counts[at] = false;
                }
            }
            case THREE -> {
                if (counted() == 4 && time - joined <= JOIN_MS) {
                    enter(State.FOUR, NEVER);
                } else {
                    counts[at] = false;
                }
            }
            case SOURCE -> {   // the second of two fingers that landed on the readout
                if (counted() == 2 && time - joined <= JOIN_MS) second(time);
                else counts[at] = false;
            }
            case DRAG_READY, DRAG -> { }   // the hand that drags may put down another finger
            default -> counts[at] = false;
        }
        if (counts[at]) joined = time;
        anchor(time);
    }

    private void second(long time) {
        sink.end();
        if (config.adjust() == null) {
            enter(State.TWO, NEVER);
            return;
        }
        adjust(time);
    }

    /** From the side inwards is Android's back, which the pad keeps from the system: here it closes. */
    private void adjustOrBack(long time) {
        findTwo();
        double from = fromX[first];
        double dx = xs[first] - from;
        boolean isInwards = from < PALM_EDGE_MM ? dx > 0 : from > config.width() - PALM_EDGE_MM && dx < 0;
        if (!isInwards || Math.abs(dx) <= Math.abs(ys[first] - fromY[first])) {
            adjust(time);
        } else if (Math.abs(dx) >= SWIPE_MM) {
            sink.haptic("start");
            sink.gesture("adjust_back");
            enter(State.DEAD, NEVER);
        }
    }

    private void adjust(long time) {
        enter(State.ADJUST, NEVER);
        findTwo();
        config.adjust().two(xs[first], ys[first], xs[other], ys[other], time);
    }

    private void begin(double x, double y, long time) {
        if (buttonAt(x, y) == null && isSourceArea(x, y)) {
            enter(State.SOURCE, NEVER);
            config.adjust().one(y, time);
            return;
        }
        since = time;
        travel = 0;
        named = false;
        edge = x < PALM_EDGE_MM || y < PALM_EDGE_MM
            || x > config.width() - PALM_EDGE_MM || y > config.height() - PALM_EDGE_MM;
        button = buttonAt(x, y);
        strip = button == null && switch (config.sideStrip()) {
            case "left" -> x < STRIP_MM;
            case "right" -> x > config.width() - STRIP_MM;
            default -> false;
        };
        boolean mayLook = config.lens() && config.adjust() == null && button == null && !strip && !edge;
        enter(State.ONE, mayLook ? time + LENS_MS : NEVER);
    }

    /** Where one finger is now. {@link #moved} follows once every finger of the sample is told. */
    void move(int id, double x, double y, double size) {
        int at = indexOf(id);
        if (at < 0) return;
        xs[at] = x;
        ys[at] = y;
        if (!counts[at]) return;
        if (size > PALM_MM) {
            becamePalm(at);
        } else {
            travel = Math.max(travel, Math.hypot(x - fromX[at], y - fromY[at]));
        }
    }

    void moved(long time) {
        tick(time);
        double x = centreX;
        double y = centreY;
        double spread = span;
        long dt = time - last;
        measure();
        last = time;
        double dx = centreX - x;
        double dy = centreY - y;
        switch (state) {
            case ONE -> {
                if (config.adjust() != null) {   // a tap that trembles still closes it
                    if (travel > TAP_MM) adjustOrBack(time);
                    return;
                }
                if (travel <= (button == null ? START_MM : BUTTON_MM)) return;
                // The way up to here is dropped: the pointer starts from rest instead of jumping.
                enter(strip ? State.SCROLL : State.MOVE, deadline);
                if (strip) sink.gesture("strip");
            }
            case MOVE -> {
                if (!named && travel > TAP_MM) {   // up to there it can still turn out to be a tap
                    named = true;
                    sink.gesture("move");
                }
                if (dx != 0 || dy != 0) sink.pointer(dx, dy, dt);
            }
            case DRAG_READY -> {
                if (travel > START_MM) drag();
            }
            case DRAG -> {
                boolean wasPushing = isPushing();
                dragSpeed = Ballistics.follow(dragSpeed, Math.hypot(dx, dy), dt);
                lean(dx, dy, time);
                if (wasPushing && isPushing()) {   // two reports for one moment would look like a slower finger
                    owedX += dx;
                    owedY += dy;
                    return;
                }
                dx += owedX;
                dy += owedY;
                owedX = owedY = 0;
                if (dx != 0 || dy != 0) sink.pointer(dx, dy, dt);
            }
            case TWO -> two(time);
            case SCROLL -> {
                if (dx != 0 || dy != 0) sink.scroll(dx, dy);
            }
            case ADJUST -> {
                findTwo();
                config.adjust().twoMoved(xs[first], ys[first], xs[other], ys[other], time);
            }
            case SOURCE -> config.adjust().oneMoved(centreY);
            case PINCH -> {
                if (span != spread && spread >= 1 && span >= 1) sink.pinch(span / spread);
            }
            case THREE -> three();
            case SWITCH -> {
                for (int step = steps(); step != 0; step = steps()) {
                    anchorX += step * SWITCH_MM;
                    stepTo(step);
                }
                switchOn(dx, time);
            }
            case FOUR -> {
                double dx4 = centreX - anchorX;
                double dy4 = centreY - anchorY;
                if (counted() < 4) return;
                if (Math.abs(dx4) >= MANY_MM && Math.abs(dx4) > Math.abs(dy4)) {
                    swipe(4, dx4 < 0 ? "left" : "right");
                } else if (Math.abs(dy4) >= MANY_MM) {
                    swipe(4, dy4 < 0 ? "up" : "down");
                }
            }
            default -> { }
        }
    }

    private int steps() {
        double way = centreX - anchorX;
        return Math.abs(way) < SWITCH_MM ? 0 : way < 0 ? -1 : 1;
    }

    private void two(long time) {
        if (counted() < 2) return;   // one has lifted: only the tap is still open
        double spread = Math.abs(span - anchorSpan);
        double way = Math.hypot(centreX - anchorX, centreY - anchorY);
        // A slow pinch moves the centre as well, but never by more than the fingers part.
        boolean isSlow = time - joined > TAP_MS && way >= SLOW_SCROLL_MM && way > spread;
        if (spread >= PINCH_MM) {
            enter(State.PINCH, NEVER);
            sink.gesture("pinch");
        } else if (way >= FAR_SCROLL_MM || way >= SCROLL_MM && way > spread || isSlow) {
            enter(State.SCROLL, NEVER);
            sink.gesture("scroll");
            sink.scroll(centreX - anchorX, centreY - anchorY);   // the way up to here: a small stroke has hardly more than that
        }
    }

    private void three() {
        double dx = centreX - anchorX;
        double dy = centreY - anchorY;
        if (counted() < 3) return;
        double wide = Math.abs(dx);
        double high = Math.abs(dy);
        if (wide >= SWITCH_START_MM && wide > 1.5 * high || wide >= MANY_MM && wide > high) {
            enter(State.SWITCH, NEVER);
            anchorX = centreX;
            pushX = 0;
            sink.switcher("start", 0);
            sink.haptic("start");
            sink.gesture("switch");
        } else if (high >= MANY_MM) {
            swipe(3, dy < 0 ? "up" : "down");
        }
    }

    private void stepTo(int step) {
        sink.switcher("step", step);
        sink.haptic("tick");
    }

    /** A phone is too narrow for many windows: while the foremost finger is at the edge they go on, until it turns back. */
    private void switchOn(double dx, long time) {
        double side = pushX != 0 ? pushX : Math.signum(dx);
        double out = toEdge(side, foremost(side), config.width());
        if (pushX == 0) {
            if (side == 0 || out > SWITCH_EDGE_MM) return;
            pushX = side;
            outX = out;
            deadline = time + SWITCH_WAIT_MS;
        } else if (out - outX >= PUSH_BACK_MM) {
            pushX = 0;
            deadline = NEVER;
            anchorX = centreX;   // the next window back is a whole step away again
        } else {
            outX = Math.min(outX, out);
        }
    }

    private double foremost(double side) {
        double most = centreX;
        for (int i = 0; i < count; i++) {
            if (counts[i] && (xs[i] - most) * side > 0) most = xs[i];
        }
        return most;
    }

    private void swipe(int fingers, String direction) {
        sink.swipe(fingers, direction);
        sink.haptic("start");
        sink.gesture("swipe" + fingers + "_" + direction);
        enter(State.DEAD, NEVER);
    }

    void up(int id, long time) {
        tick(time);
        int at = indexOf(id);
        if (at < 0) return;
        boolean counted = counts[at];
        remove(at);
        if (counted) lifted(time);
        if (count == 0 && state == State.DEAD) enter(State.IDLE, NEVER);
        anchor(time);
    }

    private void lifted(long time) {
        boolean tap = time - since <= TAP_MS && travel <= TAP_MM;
        switch (state) {
            case ONE, MOVE -> {
                if (button != null && state == State.ONE) {
                    sink.haptic("light");
                    sink.button(button.id());
                    sink.gesture("button");
                    finish();
                } else if (tap && config.adjust() != null) {
                    sink.haptic("light");
                    sink.gesture("adjust_tap");
                    finish();
                } else if (tap && !edge) {
                    click(time, "tap");
                } else {
                    finish();
                }
            }
            case DRAG_READY -> {
                if (counted() == 0) doubleClick(time);
            }
            case DRAG -> {
                if (counted() > 0) return;
                if (tap && fresh) {
                    doubleClick(time);
                } else if (tap) {   // a tap instead of dragging on: let go
                    release();
                } else {
                    enter(State.DRAG_LIFTED, config.dragLock() ? NEVER : time + LIFT_MS);
                }
            }
            case TWO, THREE, FOUR -> {
                if (counted() > 0) return;
                if (tap) manyTapped();
                finish();
            }
            case SCROLL, PINCH -> finish();
            case ADJUST, SOURCE -> {
                config.adjust().lifted(time);
                finish();
            }
            case SWITCH -> {
                sink.switcher("end", 0);
                finish();
            }
            default -> { }
        }
    }

    private void click(long time, String name) {
        sink.rewind();
        press("left");
        sink.haptic("light");
        sink.gesture(name);
        // Released at once and pressed again for a drag, Windows would count a double click.
        if (config.tapDrag()) {
            enter(State.TAP_HELD, time + HOLD_MS);
        } else {
            release();
        }
    }

    private void doubleClick(long time) {
        sink.rewind();   // before the release, so that a trembling second tap does not become a tiny drag
        sink.press(pressed, false);
        click(time, "double_tap");
    }

    private void manyTapped() {
        switch (state) {
            case TWO -> tapWith("right", "tap2");
            case THREE -> {
                switch (config.threeTap()) {
                    case "middle" -> tapWith("middle", "tap3");
                    case "search" -> {
                        sink.key("s", "win");
                        sink.haptic("light");
                        sink.gesture("tap3");
                    }
                    default -> { }
                }
            }
            default -> {
                sink.tapFour();
                sink.haptic("light");
                sink.gesture("tap4");
            }
        }
    }

    private void tapWith(String name, String gesture) {
        press(name);
        sink.press(name, false);
        pressed = null;
        sink.haptic("light");
        sink.gesture(gesture);
    }

    // --- time ---

    /** When {@link #tick} has something to do, or -1. */
    long nextDeadline() {
        return isAdjusting() ? config.adjust().nextDeadline() : deadline;
    }

    void tick(long time) {
        if (isAdjusting()) {
            config.adjust().tick(time);
            return;
        }
        if (deadline == NEVER || time < deadline) return;
        switch (state) {
            case ONE, MOVE -> {
                deadline = NEVER;
                if (travel > LENS_MM) return;
                looking = true;
                sink.lens(true);
            }
            case TAP_HELD, DRAG_LIFTED -> release();
            case DRAG_READY -> drag();
            case DRAG -> {
                long dt = time - deadline + PUSH_STEP_MS;
                sink.pointer(pushX * pushSpeed * dt + owedX, pushY * pushSpeed * dt + owedY, dt);
                owedX = owedY = 0;
                deadline = time + PUSH_STEP_MS;
            }
            case SWITCH -> {
                stepTo((int) pushX);
                deadline = time + SWITCH_STEP_MS;
            }
            default -> deadline = NEVER;
        }
    }

    private boolean isAdjusting() {
        return state == State.ADJUST || state == State.SOURCE;
    }

    private void drag() {
        enter(State.DRAG, NEVER);
        fresh = true;
        standFree();
        sink.haptic("start");
        sink.gesture("drag");
    }

    private void standFree() {
        pushX = pushY = owedX = owedY = dragSpeed = 0;
        outX = outY = PUSH_LEAVE_MM;
    }

    private boolean isPushing() {
        return pushX != 0 || pushY != 0;
    }

    /** Against the edge of a small phone a drag goes on by itself, about as fast as the finger came, until the finger turns back. */
    private void lean(double dx, double dy, long time) {
        pushX = lean(pushX, dx, centreX, config.width(), outX);
        pushY = lean(pushY, dy, centreY, config.height(), outY);
        outX = pushX == 0 ? PUSH_LEAVE_MM : Math.min(outX, toEdge(pushX, centreX, config.width()));
        outY = pushY == 0 ? PUSH_LEAVE_MM : Math.min(outY, toEdge(pushY, centreY, config.height()));
        if (!isPushing()) {
            deadline = NEVER;
        } else if (deadline == NEVER) {
            deadline = time + PUSH_STEP_MS;
            pushSpeed = Math.max(PUSH_SLOWEST, Math.min(PUSH_FASTEST, dragSpeed / 1000));
        }
    }

    private static double lean(double now, double moved, double at, double size, double out) {
        if (now != 0) {
            double left = toEdge(now, at, size);
            return left <= PUSH_LEAVE_MM && left - out < PUSH_BACK_MM ? now : 0;
        }
        double side = at <= PUSH_EDGE_MM ? -1 : at >= size - PUSH_EDGE_MM ? 1 : 0;
        return side != 0 && Math.signum(moved) == side ? side : 0;
    }

    private static double toEdge(double side, double at, double size) {
        return side < 0 ? at : size - at;
    }

    // --- endings ---

    /** The pad was switched off. Fingers that stay on the glass mean nothing until all of them are up. */
    void cancel() {
        abandon(count == 0 ? State.IDLE : State.DEAD);
    }

    /** The system took the touch away: for the fingers still on the glass no up will follow. */
    void forget() {
        if (count == 0) return;   // a tap whose button is still held has no finger to lose
        count = 0;
        cancel();
    }

    private void abandon(State next) {
        if (state == State.SWITCH) sink.switcher("cancel", 0);
        if (isAdjusting()) config.adjust().dropped();
        release();
        enter(next, NEVER);
    }

    private void release() {
        if (pressed != null) {
            sink.press(pressed, false);
            pressed = null;
        }
        finish();
    }

    private void finish() {
        sink.end();
        enter(count == 0 ? State.IDLE : State.DEAD, NEVER);
    }

    private void press(String name) {
        pressed = name;
        sink.press(name, true);
    }

    private void enter(State next, long until) {
        state = next;
        deadline = until;
        if (looking && next != State.MOVE) {
            looking = false;
            sink.lens(false);
        }
    }

    // --- fingers ---

    private void becamePalm(int at) {
        counts[at] = false;
        int left = counted();
        switch (state) {
            case TWO, SCROLL, PINCH -> {
                if (left == 1) {   // the heel of the hand lay down beside the finger: the finger goes on alone
                    sink.end();
                    enter(State.MOVE, NEVER);
                    travel = Double.MAX_VALUE;   // but it is no tap any more
                } else {
                    abandon(State.DEAD);
                }
            }
            case DRAG_READY, DRAG -> {
                if (left == 0) abandon(State.DEAD);
            }
            case IDLE, DEAD -> { }
            default -> abandon(State.DEAD);
        }
        anchor(last);
    }

    /** The number of fingers changed, so their centre jumped: measure from here. */
    private void anchor(long time) {
        measure();
        anchorX = centreX;
        anchorY = centreY;
        anchorSpan = span;
        last = time;
    }

    private void measure() {
        double x = 0;
        double y = 0;
        int n = 0;
        int one = -1;
        double spread = 0;
        for (int i = 0; i < count; i++) {
            if (!counts[i]) continue;
            x += xs[i];
            y += ys[i];
            if (n++ == 0) {
                one = i;
            } else if (n == 2) {
                spread = Math.hypot(xs[i] - xs[one], ys[i] - ys[one]);
            }
        }
        if (n == 0) return;
        centreX = x / n;
        centreY = y / n;
        span = spread;
    }

    private int counted() {
        int n = 0;
        for (int i = 0; i < count; i++) {
            if (counts[i]) n++;
        }
        return n;
    }

    /** The two that count, by their places in the arrays, or the only one twice. */
    private void findTwo() {
        first = other = -1;
        for (int i = 0; i < count; i++) {
            if (!counts[i]) continue;
            if (first < 0) first = i;
            else if (other < 0) other = i;
        }
        if (other < 0) other = first;
    }

    private boolean isSourceArea(double x, double y) {
        return config.adjust() != null && config.adjust().isSourceArea(x, y);
    }

    private int indexOf(int id) {
        for (int i = 0; i < count; i++) {
            if (ids[i] == id) return i;
        }
        return -1;
    }

    private void remove(int at) {
        count--;
        int behind = count - at;
        System.arraycopy(ids, at + 1, ids, at, behind);
        System.arraycopy(xs, at + 1, xs, at, behind);
        System.arraycopy(ys, at + 1, ys, at, behind);
        System.arraycopy(fromX, at + 1, fromX, at, behind);
        System.arraycopy(fromY, at + 1, fromY, at, behind);
        System.arraycopy(counts, at + 1, counts, at, behind);
    }

    private Button buttonAt(double x, double y) {
        for (Button each : config.buttons()) {
            if (each.holds(x, y)) return each;
        }
        return null;
    }
}
