package com.opendex.tools;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.os.Build;

import java.util.ArrayList;
import java.util.List;

/**
 * Opens and starts the recording end of a registered audio mix, by the first way that this phone accepts:
 *
 * <ol>
 *   <li>{@code sink}: AudioPolicy.createAudioRecordSink, the framework's own way. It takes no context: the caller's identity is the
 *       process's Application ({@link SystemContext#adoptApplication}).
 *   <li>{@code sink_again}: the same after {@link #RETRY_MS}. The remote submix input has one owner, and a capture that has just
 *       ended may not have let go of it yet.
 *   <li>{@code context}: the same record built by hand, with the shell's context given outright (API 31+).
 * </ol>
 *
 * A record counts only when it is initialized, RECORDS, and its source is REMOTE_SUBMIX. No way here ever names another source:
 * the next one that a shell may open is the microphone, and a fallback must not turn "no sound" into "listening to the room".
 */
final class MixRecorder {

    /** MediaRecorder.AudioSource.REMOTE_SUBMIX (written out: it is the point of this class). */
    static final int REMOTE_SUBMIX = 8;
    private static final String FIXED_VOLUME_TAG = "fixedVolume";     // AudioRecord.SUBMIX_FIXED_VOLUME, @SystemApi
    private static final long RETRY_MS = 300;

    /** The started record, and the way that opened it. */
    static final class Opened {
        final AudioRecord record;
        final String way;

        Opened(AudioRecord record, String way) {
            this.record = record;
            this.way = way;
        }
    }

    /** Every way was refused. The message lists them: {@code sink: …; sink_again: …; context: …}. */
    static final class Refused extends Exception {
        Refused(String ways) {
            super(ways);
        }
    }

    private interface Way {
        AudioRecord open() throws Throwable;
    }

    private MixRecorder() {}

    static Opened open(Object policy, Object mix, Context shell, AudioFormat format) throws Refused {
        List<String> refusals = new ArrayList<>();
        Way sink = () -> (AudioRecord) policy.getClass().getMethod("createAudioRecordSink", mix.getClass()).invoke(policy, mix);
        Opened opened = attempt("sink", sink, refusals);
        if (opened == null) {
            try {
                Thread.sleep(RETRY_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new Refused(String.join("; ", refusals));
            }
            opened = attempt("sink_again", sink, refusals);
        }
        if (opened == null && Build.VERSION.SDK_INT >= 31) {
            opened = attempt("context", () -> withContext(mix, shell, format), refusals);
        }
        if (opened == null) throw new Refused(String.join("; ", refusals));
        return opened;
    }

    private static AudioRecord withContext(Object mix, Context shell, AudioFormat format) throws Throwable {
        AudioAttributes.Builder attributes = new AudioAttributes.Builder();
        // Both hidden: the source, and the tag that names THIS mix. Without the tag the record would be of the whole phone.
        AudioAttributes.Builder.class.getMethod("setInternalCapturePreset", int.class).invoke(attributes, REMOTE_SUBMIX);
        String address = (String) mix.getClass().getMethod("getRegistration").invoke(mix);
        if (address == null || address.isEmpty()) throw new IllegalStateException("the mix has no address");
        AudioAttributes.Builder.class.getMethod("addTag", String.class).invoke(attributes, "addr=" + address);
        AudioAttributes.Builder.class.getMethod("addTag", String.class).invoke(attributes, FIXED_VOLUME_TAG);
        AudioRecord.Builder builder = new AudioRecord.Builder();
        builder.setContext(shell);
        AudioRecord.Builder.class.getMethod("setAudioAttributes", AudioAttributes.class).invoke(builder, attributes.build());
        return builder.setAudioFormat(format)
                .setBufferSizeInBytes(AudioRecord.getMinBufferSize(
                        AudioRouter.SAMPLE_RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT))
                .build();
    }

    private static Opened attempt(String name, Way way, List<String> refusals) {
        AudioRecord record = null;
        try {
            record = way.open();
            String problem = start(record);
            if (problem == null) return new Opened(record, name);
            refusals.add(name + ": " + problem);
        } catch (Throwable t) {
            refusals.add(name + ": " + AudioRouter.rootMessage(t));
        }
        if (record != null) {
            try { record.release(); } catch (Throwable ignored) {}
        }
        return null;
    }

    /** Starts it; what is wrong with it, or null. */
    private static String start(AudioRecord record) {
        if (record == null) return "null";
        if (record.getState() != AudioRecord.STATE_INITIALIZED) return "not initialized";
        if (record.getAudioSource() != REMOTE_SUBMIX) return "wrong source " + record.getAudioSource();
        record.startRecording();
        return record.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING ? null : "did not start";
    }
}
