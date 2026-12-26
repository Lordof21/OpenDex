package android.media.audiopolicy;

import android.media.AudioFormat;

/** Test stand-in. */
public class AudioMix {
    public static final int ROUTE_FLAG_RENDER = 1, ROUTE_FLAG_LOOP_BACK = 2, ROUTE_FLAG_LOOP_BACK_RENDER = 3;
    public String getRegistration() { return "policy:mix:0"; }

    public static class Builder {
        public Builder(AudioMixingRule rule) {}
        public Builder setFormat(AudioFormat format) { return this; }
        public Builder setRouteFlags(int flags) { return this; }
        public AudioMix build() { return new AudioMix(); }
    }
}
