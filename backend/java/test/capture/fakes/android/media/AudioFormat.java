package android.media;

/** Test stand-in: a value object without the native sample converters. */
public class AudioFormat {
    public static final int CHANNEL_IN_STEREO = 12, CHANNEL_OUT_STEREO = 12, ENCODING_PCM_16BIT = 2;

    public static class Builder {
        public Builder setEncoding(int encoding) { return this; }
        public Builder setSampleRate(int rate) { return this; }
        public Builder setChannelMask(int mask) { return this; }
        public AudioFormat build() { return new AudioFormat(); }
    }
}
