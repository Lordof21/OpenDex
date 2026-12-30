package android.os;

/** ApplicationInfo records its creation time using this native clock. */
public final class SystemClock {
    public static long uptimeMillis() {
        return System.nanoTime() / 1_000_000;
    }
}
