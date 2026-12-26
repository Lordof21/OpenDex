package android.media.audiopolicy;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;

/** Test stand-in: the sink is opened exactly as AOSP opens it, with the constructor that takes no context. */
public class AudioPolicy {
    /** Answers null instead of a sink, as a policy that is not ready does. */
    public static boolean noSink;

    public AudioRecord createAudioRecordSink(AudioMix mix) {
        if (noSink) return null;
        AudioAttributes attributes = new AudioAttributes.Builder().setInternalCapturePreset(8 /* REMOTE_SUBMIX */).build();
        return new AudioRecord(attributes, new AudioFormat.Builder().build(), 4096, 0);
    }

    public static class Builder {
        public Builder(Context context) {}
        public Builder addMix(AudioMix mix) { return this; }
        public AudioPolicy build() { return new AudioPolicy(); }
    }
}
