package com.opendex.phone.link;

import org.json.JSONObject;

/** One count for the whole app, because the PC drops what is older than the last one. UI thread only. */
public final class VolumeMessage {
    private static int count;

    private VolumeMessage() { }

    /** {@code isFinal}: nothing follows, so this level is the one to keep. */
    public static JSONObject of(String source, int level, boolean isFinal) {
        return Wire.message("volume", "src", source, "level", level, "final", isFinal, "n", ++count);
    }
}
