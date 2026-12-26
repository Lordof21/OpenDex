package android.media;

import android.media.audiopolicy.AudioPolicy;

/** Test stand-in: the phone's audio service, as far as a capture needs it. */
public class AudioManager {
    public static final int AUDIO_SESSION_ID_GENERATE = 0;
    public static int registered, unregistered;

    static int registerAudioPolicyStatic(AudioPolicy policy) {
        registered++;
        return 0;
    }

    static void unregisterAudioPolicyAsyncStatic(AudioPolicy policy) {
        unregistered++;
    }
}
