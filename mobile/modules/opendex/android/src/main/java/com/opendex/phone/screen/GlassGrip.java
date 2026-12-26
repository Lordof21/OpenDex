package com.opendex.phone.screen;

/**
 * One finger rests, two others spread: the picture itself is enlarged on this phone and drawn along, whatever is in it. As a mouse and
 * as a touch screen alike, so nothing has to be switched before. Three fingers that land together are the PC's shortcuts; what tells
 * them apart is that the first one has rested. Lengths in pixels, times in milliseconds; no Android class.
 */
final class GlassGrip {
    static final long REST_MS = 200;
    private static final int MOST = 10;
    private static final int NOBODY = -1;

    private double slop;
    private final int[] ids = new int[MOST];
    private final double[] xs = new double[MOST];
    private final double[] ys = new double[MOST];
    private int count;
    private int thumb = NOBODY;                // the one that rests
    private long since;
    private double fromX;
    private double fromY;
    private boolean rests;
    private boolean active;

    // Of the fingers beside the thumb, when they were last looked at
    private int others;
    private double centreX;
    private double centreY;
    private double span;

    /** What {@link #moved} has found: how much larger, around which place, and how far along. */
    double ratio = 1;
    double x;
    double y;
    double dx;
    double dy;

    /** {@code slop}: how far a resting finger trembles. */
    GlassGrip(double slop) {
        this.slop = slop;
    }

    void setSlop(double slop) {
        this.slop = slop;
    }

    /** From here until the last finger is up all of them belong to the picture. */
    boolean isActive() {
        return active;
    }

    /** True when this finger takes the picture: until now the others may have meant something else. */
    boolean down(int id, double px, double py, long time) {
        if (count == MOST) return false;
        if (count == 0) {
            thumb = id;
            since = time;
            fromX = px;
            fromY = py;
            rests = true;
            active = false;
        } else if (count == 1 && time - since < REST_MS) {
            rests = false;
        }
        ids[count] = id;
        xs[count] = px;
        ys[count++] = py;
        boolean takes = !active && rests && count == 3;
        if (takes) active = true;
        look();
        return takes;
    }

    void move(int id, double px, double py) {
        for (int i = 0; i < count; i++) {
            if (ids[i] != id) continue;
            xs[i] = px;
            ys[i] = py;
        }
        if (id == thumb && Math.hypot(px - fromX, py - fromY) > slop) rests = false;
    }

    /** After every finger of a sample was told. */
    void moved() {
        double oldX = centreX;
        double oldY = centreY;
        double oldSpan = span;
        look();
        boolean counts = active && others > 0;
        ratio = counts && others > 1 && oldSpan > slop && span > slop ? span / oldSpan : 1;
        x = centreX;
        y = centreY;
        dx = counts ? centreX - oldX : 0;
        dy = counts ? centreY - oldY : 0;
    }

    void up(int id) {
        for (int i = 0; i < count; i++) {
            if (ids[i] != id) continue;
            count--;
            System.arraycopy(ids, i + 1, ids, i, count - i);
            System.arraycopy(xs, i + 1, xs, i, count - i);
            System.arraycopy(ys, i + 1, ys, i, count - i);
            break;
        }
        if (id == thumb) thumb = NOBODY;       // the two go on without it
        if (count == 0) active = false;
        look();
    }

    void forget() {
        count = 0;
        thumb = NOBODY;
        active = false;
    }

    /** Their number may have changed, so their centre may have jumped. */
    private void look() {
        double sumX = 0;
        double sumY = 0;
        int n = 0;
        int one = NOBODY;
        double spread = 0;
        for (int i = 0; i < count; i++) {
            if (ids[i] == thumb) continue;
            sumX += xs[i];
            sumY += ys[i];
            if (n++ == 0) one = i;
            else if (n == 2) spread = Math.hypot(xs[i] - xs[one], ys[i] - ys[one]);
        }
        others = n;
        if (n == 0) return;
        centreX = sumX / n;
        centreY = sumY / n;
        span = spread;
    }
}
