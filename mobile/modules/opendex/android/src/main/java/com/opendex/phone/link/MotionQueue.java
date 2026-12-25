package com.opendex.phone.link;

import java.util.Arrays;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Motion on its way from the UI thread to the link thread. Every packet carries the whole way of its gesture, so a
 * newer one takes the place of one that still waits, as long as no other message came between them. Fixed arrays:
 * a moving finger creates no garbage. The lock is only held for a few copies.
 */
final class MotionQueue {
    private static final int ROOM = 16;
    private static final int SAMPLES = 256;

    private final int[] modes = new int[ROOM];
    private final int[] gestures = new int[ROOM];
    private final long[] seqs = new long[ROOM];
    private final long[] times = new long[ROOM];
    private final int[] xs = new int[ROOM];
    private final int[] ys = new int[ROOM];
    private final long[] asked = new long[ROOM];
    private int head;
    private int size;
    private boolean sealed;

    private final int[] waited = new int[SAMPLES];   // microseconds between the finger's sample and its write
    private long taken;

    // The entry that take() has brought; only the link thread reads it.
    private int mode;
    private int gesture;
    private long seq;
    private long time;
    private int x;
    private int y;

    /** True when the link thread has one more entry to fetch. */
    synchronized boolean put(int mode, int gesture, long seq, long time, int x, int y) {
        int at = (head + size - 1 + ROOM) % ROOM;
        boolean replaces = size > 0 && !sealed && gestures[at] == gesture && modes[at] == mode;
        if (!replaces) {
            if (size == ROOM) return false;   // the line hangs; the next packet carries this way as well
            at = (at + 1) % ROOM;
            size++;
            sealed = false;
        }
        modes[at] = mode;
        gestures[at] = gesture;
        seqs[at] = seq;
        times[at] = time;
        xs[at] = x;
        ys[at] = y;
        asked[at] = System.nanoTime();
        return !replaces;
    }

    /** Another message follows: what is waiting must leave before it. */
    synchronized void seal() {
        sealed = true;
    }

    synchronized void clear() {
        size = 0;
    }

    synchronized boolean take() {
        if (size == 0) return false;
        mode = modes[head];
        gesture = gestures[head];
        seq = seqs[head];
        time = times[head];
        x = xs[head];
        y = ys[head];
        waited[(int) (taken++ % SAMPLES)] = (int) ((System.nanoTime() - asked[head]) / 1_000);
        head = (head + 1) % ROOM;
        size--;
        return true;
    }

    int packet(byte[] out, boolean datagram) {
        return Wire.motion(out, datagram, mode, false, gesture, seq, time, x, y);
    }

    /** How many packets there were, and how long the last ones waited, in microseconds. */
    JSONObject times() throws JSONException {
        int[] last;
        long count;
        synchronized (this) {
            count = taken;
            last = Arrays.copyOf(waited, (int) Math.min(taken, SAMPLES));
        }
        Arrays.sort(last);
        return new JSONObject().put("count", count)
            .put("p50", last.length == 0 ? 0 : last[last.length / 2])
            .put("p95", last.length == 0 ? 0 : last[last.length * 95 / 100]);
    }
}
