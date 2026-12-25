package com.opendex.phone.pad;

/**
 * The pointer's speed curve: a slow finger is precise, a fast one crosses the monitor. Everything is in millimetres and
 * milliseconds, so the same way of the finger gives the same way of the pointer on every phone.
 */
final class Ballistics {
    private static final double SLOW = 25;         // mm/s. Below it LOW, above FAST HIGH, between them a smooth step
    private static final double FAST = 350;
    private static final double LOW = 0.75;
    private static final double HIGH = 2.6;
    private static final double SHARE = 0.35;      // of a sample's speed that counts at once, at 120 samples a second
    private static final double SAMPLE_MS = 8;
    private static final double SHORTEST_MS = 4;   // two samples with nearly the same time would look infinitely fast

    double pointerSpeed = 1;
    boolean linear;

    /** The result of the last {@link #apply}. Fields and not a new object: a moving finger creates no garbage. */
    double x;
    double y;

    private double speed;

    void reset() {
        speed = 0;
    }

    void apply(double dx, double dy, long dt) {
        speed = follow(speed, Math.hypot(dx, dy), dt);
        double gain = pointerSpeed * (linear ? 1 : curve(speed));
        x = dx * gain;
        y = dy * gain;
    }

    static double curve(double speed) {
        return LOW + (HIGH - LOW) * between(speed, SLOW, FAST);
    }

    /** The smoothed speed of a finger in mm/s, after it has gone this way in this time. */
    static double follow(double speed, double way, long dt) {
        double ms = Math.max(dt, SHORTEST_MS);
        // The share grows with the gap: a phone that samples half as often must not feel twice as sluggish.
        return speed + (way * 1000 / ms - speed) * (1 - Math.pow(1 - SHARE, ms / SAMPLE_MS));
    }

    /** 0 up to {@code slow}, 1 from {@code fast} on, and a smooth step between them. */
    static double between(double speed, double slow, double fast) {
        double t = Math.min(1, Math.max(0, (speed - slow) / (fast - slow)));
        return t * t * (3 - 2 * t);
    }
}
