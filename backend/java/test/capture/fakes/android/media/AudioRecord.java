package android.media;

import android.app.ActivityThread;
import android.content.AttributionSource;
import android.content.Context;

import java.util.ArrayList;
import java.util.List;

/**
 * Test stand-in for the phone's recorder. WHO asks is worked out as android.media.AudioRecord does it (android13…16-release):
 * without a context the identity is ActivityThread.currentApplication()'s, and where there is none, the FIRST package of the uid,
 * which on a Samsung is not the shell. Android 16 then refuses: the record stays uninitialized.
 */
public class AudioRecord {
    public static final int STATE_UNINITIALIZED = 0, STATE_INITIALIZED = 1;
    public static final int RECORDSTATE_STOPPED = 1, RECORDSTATE_RECORDING = 3;
    public static final int READ_BLOCKING = 0, READ_NON_BLOCKING = 1, ERROR_DEAD_OBJECT = -6, SUCCESS = 0;
    public static final String SUBMIX_FIXED_VOLUME = "fixedVolume";

    /** The first package of uid 2000 on this phone. */
    public static String firstPackageOfShellUid = "com.samsung.android.shellcompanion";
    /** The next records that are refused whoever asks (the last session has not let go of the input yet). */
    public static int busy;
    /** Refuses every record that is not opened with a context, whoever the application is. */
    public static boolean onlyWithContext;
    /** What getAudioSource() answers for a record built with a context. */
    public static int builtSource = 8;
    public static final List<String> log = new ArrayList<>();
    public static int open;

    private final int state, source;
    private boolean recording, released;

    public AudioRecord(AudioAttributes attributes, AudioFormat format, int bufferBytes, int sessionId) {
        this(attributes, whoAsks(), false);
    }

    private AudioRecord(AudioAttributes attributes, String who, boolean withContext) {
        boolean refused = !"com.android.shell".equals(who) || (onlyWithContext && !withContext);
        if (!refused && busy > 0) {
            busy--;
            refused = true;
        }
        source = withContext ? builtSource : attributes.getCapturePreset();
        state = refused ? STATE_UNINITIALIZED : STATE_INITIALIZED;
        if (!refused) open++;
        log.add((withContext ? "context" : "sink") + "/" + who + "/" + (refused ? "refused" : "ok"));
    }

    private static String whoAsks() {
        android.app.Application app = ActivityThread.currentApplication();
        if (app == null) return firstPackageOfShellUid;
        AttributionSource source = app.getAttributionSource();
        return source.getPackageName();
    }

    public static int getMinBufferSize(int rate, int channels, int encoding) { return 4096; }
    public int getState() { return state; }
    public int getAudioSource() { return source; }
    public int getRecordingState() { return recording ? RECORDSTATE_RECORDING : RECORDSTATE_STOPPED; }

    public void startRecording() {
        if (state != STATE_INITIALIZED) throw new IllegalStateException("startRecording() called on an uninitialized AudioRecord.");
        recording = true;
    }

    public void stop() { recording = false; }

    public void release() {
        if (!released && state == STATE_INITIALIZED) open--;
        released = true;
        recording = false;
    }

    public int read(byte[] data, int offset, int size, int mode) {
        try { Thread.sleep(5); } catch (InterruptedException e) { return -1; }
        return recording ? size : 0;
    }

    public static class Builder {
        private Context context;
        private AudioAttributes attributes;

        public Builder setContext(Context c) { context = c; return this; }
        public Builder setAudioAttributes(AudioAttributes a) { attributes = a; return this; }
        public Builder setAudioFormat(AudioFormat f) { return this; }
        public Builder setBufferSizeInBytes(int bytes) { return this; }

        public AudioRecord build() {
            AudioRecord r = new AudioRecord(attributes, context == null ? whoAsks() : context.getAttributionSource().getPackageName(), context != null);
            if (r.getState() != STATE_INITIALIZED) throw new UnsupportedOperationException("Cannot create AudioRecord");
            return r;
        }
    }
}
