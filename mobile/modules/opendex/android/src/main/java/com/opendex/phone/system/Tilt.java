package com.opendex.phone.system;

/** Which way a phone is held. */
final class Tilt {
    /** How far from a right angle still counts, in degrees. */
    private static final int SLOPE = 30;

    private Tilt() {}

    /**
     * Whether it is held the way that was asked for. {@code degrees}: 0 is upright, 90 and 270 are its sides, and a
     * negative number says that it lies on a table.
     */
    static boolean isHeld(String orientation, int degrees) {
        if (degrees < 0) return false;
        int fromSide = Math.abs(degrees % 180 - 90);
        return switch (orientation) {
            case "landscape" -> fromSide <= SLOPE;
            case "portrait" -> fromSide >= 90 - SLOPE;
            default -> false;
        };
    }
}
