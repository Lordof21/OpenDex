package com.opendex.tools;

import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.audiopolicy.AudioPolicy;

/** Starts one capture of the daemon's own AudioRouter.AppCapture on a pretended phone and says what became of it. */
public final class AudioCaptureHarness {
    public static void main(String[] args) throws Exception {
        for (String set : args) {
            String[] kv = set.split("=", 2);
            switch (kv[0]) {
                case "busy": AudioRecord.busy = Integer.parseInt(kv[1]); break;
                case "only_with_context": AudioRecord.onlyWithContext = true; break;
                case "built_source": AudioRecord.builtSource = Integer.parseInt(kv[1]); break;
                case "no_sink": AudioPolicy.noSink = true; break;
                default: throw new IllegalArgumentException(set);
            }
        }
        final int[] bytes = {0};
        AudioRouter.Sink sink = new AudioRouter.Sink() {
            @Override public void onPcm(int id, long ptsUs, byte[] data, int len) { bytes[0] += len; }
            @Override public void onEnd(int id) {}
        };
        AudioRouter.AppCapture capture = new AudioRouter.AppCapture("com.example.music", 10123, AudioRouter.Route.PC, 1, sink);
        String error = "-";
        try {
            capture.start();
            Thread.sleep(150);
        } catch (Throwable t) {
            error = t.getMessage();
        }
        boolean heard = bytes[0] > 0;
        capture.stop();
        System.out.println("RESULT heard=" + heard + " error=" + error + " tried=" + AudioRecord.log
                + " left_open=" + AudioRecord.open + " policies=" + AudioManager.registered + "/" + AudioManager.unregistered);
        System.exit(0);
    }
}
