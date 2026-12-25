package com.opendex.phone.keys;

import java.util.ArrayList;
import java.util.List;

/**
 * What has to be typed on the PC when the text on the phone has changed. The text cursor there is always behind the
 * last character, so a change in the middle deletes everything from there on and writes it anew.
 */
final class TypingDiff {
    /** {@code deleted}: how many times Backspace. {@code inserted}: what follows. */
    record Diff(int deleted, String inserted) { }

    private static final int JOINER = 0x200D;
    private static final int FIRST_SYMBOL = 0x2000;

    private TypingDiff() { }

    static Diff diff(String old, String now) {
        int same = 0;
        while (same < old.length()) {
            int end = next(old, same);
            if (end != next(now, same) || !old.regionMatches(same, now, same, end - same)) break;
            same = end;
        }
        int deleted = 0;
        for (int at = same; at < old.length(); at = next(old, at)) deleted++;
        return new Diff(deleted, now.substring(same));
    }

    /** The text in pieces of at most {@code most} units, none of which ends in the middle of a character. */
    static List<String> chunk(String text, int most) {
        List<String> pieces = new ArrayList<>();
        for (int start = 0; start < text.length(); ) {
            int end = Math.min(text.length(), start + most);
            if (end < text.length() && Character.isLowSurrogate(text.charAt(end))) end--;
            pieces.add(text.substring(start, end));
            start = end;
        }
        return pieces;
    }

    /**
     * Where the character that begins at {@code at} is over for one press of Backspace: an emoji goes with everything
     * that it is put together from, an accent goes alone.
     */
    static int next(String text, int at) {
        int length = text.length();
        if (at >= length) return length;
        int first = text.codePointAt(at);
        int end = at + Character.charCount(first);
        if (isFlagLetter(first) && end < length && isFlagLetter(text.codePointAt(end))) return end + 2;
        while (end < length) {
            int more = text.codePointAt(end);
            if (more == JOINER && first >= FIRST_SYMBOL && end + 1 < length) {
                end += 1 + Character.charCount(text.codePointAt(end + 1));
            } else if (isDecoration(more)) {
                end += Character.charCount(more);
            } else {
                break;
            }
        }
        return end;
    }

    private static boolean isFlagLetter(int point) {
        return point >= 0x1F1E6 && point <= 0x1F1FF;
    }

    /** The choice of an emoji's look, a skin tone, the frame of a keycap, the letters of a region's flag. */
    private static boolean isDecoration(int point) {
        return point == 0xFE0F || point == 0x20E3
            || point >= 0x1F3FB && point <= 0x1F3FF
            || point >= 0xE0020 && point <= 0xE007F;
    }
}
