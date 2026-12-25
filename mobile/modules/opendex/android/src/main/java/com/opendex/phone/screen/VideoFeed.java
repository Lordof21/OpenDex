package com.opendex.phone.screen;

import com.opendex.phone.link.Wire.VideoHeader;

/**
 * Which frames a decoder may have. Every frame builds on the one before it, so after a gap nothing makes sense until
 * the next key frame. No Android class and no clock, so ScreenMathTest can play every situation.
 */
final class VideoFeed {
    enum Verdict { DECODE, DROP, ASK_KEY }

    /** A question for a key frame that was lost, or answered with one that did not fit, is asked again after this. */
    static final long REPEAT_MS = 1_500;
    private static final long NEVER = Long.MIN_VALUE / 2;

    private final long view;
    private boolean broken = true;             // the decoder has nothing to build on
    private long last = -1;
    private long asked = NEVER;

    VideoFeed(long view) {
        this.view = view;
    }

    boolean isOurs(long view) {
        return view == this.view;
    }

    Verdict onFrame(VideoHeader frame, long now) {
        if (!isOurs(frame.view())) return Verdict.DROP;
        boolean follows = frame.frame() == (last + 1 & 0xFFFFFFFFL);
        last = frame.frame();
        if (frame.key()) {
            broken = false;
            asked = NEVER;
            return Verdict.DECODE;
        }
        if (!broken && follows) return Verdict.DECODE;
        return gap(now) ? Verdict.ASK_KEY : Verdict.DROP;
    }

    /** The decoder that comes next knows nothing. */
    void startOver() {
        broken = true;
        asked = NEVER;
    }

    /** A frame has not reached the decoder. True when a key frame is to be asked for now. */
    boolean gap(long now) {
        broken = true;
        if (now - asked < REPEAT_MS) return false;
        asked = now;
        return true;
    }
}
