package com.opendex.phone.screen;

import java.util.Arrays;

/**
 * Fingers on the picture as the PC wants them: at most ten, each with a number from 0 to 9, a phase and a place as a
 * share of the picture. One that lands beside the picture does not count; one that slides out stays at the border.
 */
final class TouchMapper {
    static final int DOWN = 0;
    static final int MOVE = 1;
    static final int UP = 2;
    static final int CANCEL = 3;

    private static final int MOST = 10;
    private static final int WHOLE = 65_535;
    private static final int NOBODY = -1;

    /** What {@link #next} has filled: the first {@code count} entries. */
    int count;
    final int[] ids = new int[MOST];
    final int[] phases = new int[MOST];
    final int[] xs = new int[MOST];
    final int[] ys = new int[MOST];

    private final PicturePlace place;
    // By the number that the PC knows. One whose finger is gone rests for a frame: Windows would take it for the same.
    private final int[] pointers = new int[MOST];
    private final int[] now = new int[MOST];
    private final int[] atX = new int[MOST];
    private final int[] atY = new int[MOST];
    private final boolean[] rests = new boolean[MOST];

    TouchMapper(PicturePlace place) {
        this.place = place;
        Arrays.fill(pointers, NOBODY);
    }

    /** False when this finger does not count. */
    boolean down(int pointer, double x, double y) {
        double shareX = (x - place.left()) / place.width();
        double shareY = (y - place.top()) / place.height();
        if (!(shareX >= 0 && shareX <= 1 && shareY >= 0 && shareY <= 1)) return false;   // also without a picture
        for (int id = 0; id < MOST; id++) {
            if (pointers[id] != NOBODY || rests[id]) continue;
            pointers[id] = pointer;
            now[id] = DOWN;
            put(id, x, y);
            return true;
        }
        return false;
    }

    void move(int pointer, double x, double y) {
        int id = find(pointer);
        if (id != NOBODY) put(id, x, y);
    }

    /** False when this finger has never counted. It lifts where it was last: rolling off the glass is no movement. */
    boolean up(int pointer) {
        int id = find(pointer);
        if (id == NOBODY) return false;
        now[id] = UP;
        return true;
    }

    /** The PC forgets all of them, and so does the phone until they land anew. False when there are none. */
    boolean cancel() {
        if (!isTouched()) return false;
        Arrays.fill(now, CANCEL);
        return true;
    }

    boolean isTouched() {
        for (int pointer : pointers) {
            if (pointer != NOBODY) return true;
        }
        return false;
    }

    /** Writes every finger that is on the glass, and those that have just left it, into the four arrays. */
    void next() {
        count = 0;
        for (int id = 0; id < MOST; id++) {
            rests[id] = false;
            if (pointers[id] == NOBODY) continue;
            ids[count] = id;
            phases[count] = now[id];
            xs[count] = atX[id];
            ys[count] = atY[id];
            count++;
            if (now[id] >= UP) {
                pointers[id] = NOBODY;
                rests[id] = true;
            }
            now[id] = MOVE;
        }
    }

    /** Whether what {@link #next} has written is only about where the fingers are. */
    boolean isMove() {
        for (int i = 0; i < count; i++) {
            if (phases[i] != MOVE) return false;
        }
        return true;
    }

    private int find(int pointer) {
        for (int id = 0; id < MOST; id++) {
            if (pointers[id] == pointer) return id;
        }
        return NOBODY;
    }

    private void put(int id, double x, double y) {
        atX[id] = share((x - place.left()) / place.width());
        atY[id] = share((y - place.top()) / place.height());
    }

    private static int share(double at) {
        return (int) Math.round(Math.max(0, Math.min(1, at)) * WHOLE);
    }
}
