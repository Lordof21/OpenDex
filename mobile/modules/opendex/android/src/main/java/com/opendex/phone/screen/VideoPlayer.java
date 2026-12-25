package com.opendex.phone.screen;

import android.media.MediaCodec.CodecException;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Surface;
import androidx.annotation.Nullable;
import com.opendex.phone.link.Channel;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Frame;
import com.opendex.phone.link.Wire.Problem;
import com.opendex.phone.link.Wire.VideoConfig;
import com.opendex.phone.link.Wire.VideoHeader;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** One live picture of the PC, from its number to its end: the channel that brings it, and the decoder. */
final class VideoPlayer {
    /** Called on the UI thread, and never after {@link #close}. */
    interface Listener {
        /** The picture is about to have another shape. The last frame of the old one still shows. */
        void changing();

        /** The first frame of a new shape is on the glass. */
        void changed(int width, int height);

        void failed(String code);
    }

    private static final String TAG = "OpenDeXVideo";
    /** Decoders that broke one after the other, without a frame between them. */
    private static final int MOST_BROKEN = 3;

    private final LinkCore link;
    private final long view;
    private final Listener listener;
    private final VideoFeed feed;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile boolean isClosed;
    private volatile long shown;
    @Nullable private volatile Channel channel;

    // Guarded by this: the surface belongs to the UI thread and is used on `opendex-video`
    @Nullable private Surface surface;
    @Nullable private VideoDecoder decoder;
    @Nullable private VideoConfig config;
    private byte[] header = {};
    private volatile int brokenOnes;

    VideoPlayer(LinkCore link, long view, Listener listener) {
        this.link = link;
        this.view = view;
        this.listener = listener;
        feed = new VideoFeed(view);
        new Thread(this::run, "opendex-video").start();
    }

    /** The number of the frame on the glass, 0 before the first. */
    long shown() {
        return shown;
    }

    /** Null before the surface goes away: afterwards nothing draws on it any more. */
    synchronized void setSurface(@Nullable Surface next) {
        if (next == surface) return;
        surface = next;
        dropDecoder();
        if (next != null && config != null && feed.gap(SystemClock.uptimeMillis())) askKey();
    }

    /** Returns at once but for the decoder, which lets go of the surface. The last frame stays on it. */
    void close() {
        isClosed = true;
        ui.removeCallbacksAndMessages(null);
        Channel open = channel;
        if (open != null) open.close();
        setSurface(null);
    }

    private void run() {
        String code = "lost";                  // also when the PC ends the channel: it says elsewhere why
        try {
            play();
        } catch (Problem problem) {
            code = problem.code;
        } catch (IOException broken) {
            Log.i(TAG, "the picture's channel broke");
        }
        String why = code;
        tell(() -> listener.failed(why));
    }

    private void tell(Runnable news) {
        ui.post(() -> {
            if (!isClosed) news.run();
        });
    }

    private void play() throws IOException {
        Channel open;
        try {
            open = channel = link.openChannel("video", new JSONObject().put("view", view));
        } catch (JSONException impossible) {   // a number under a constant name
            throw new IllegalStateException(impossible);
        }
        try {
            for (Frame frame; !isClosed && (frame = open.read()) != null; ) {
                if (take(frame)) askKey();
            }
        } finally {
            link.close(open);
        }
    }

    private void askKey() {
        link.send(Wire.message("view.key", "view", view));
    }

    /** True when a key frame is to be asked for. */
    private synchronized boolean take(Frame frame) throws Problem {
        byte[] body = frame.body();
        long now = SystemClock.uptimeMillis();
        if (frame.kind() == Wire.VIDEO_CONFIG) {
            VideoConfig next = Wire.videoConfig(body);
            if (!feed.isOurs(next.view())) return false;
            config = next;
            header = body;
            dropDecoder();
            tell(listener::changing);
            return false;                      // a key frame follows
        }
        if (surface == null) return false;     // when there is one again, it begins with a key frame
        VideoHeader about = Wire.videoHeader(body);
        return switch (feed.onFrame(about, now)) {
            case DROP -> false;
            case ASK_KEY -> true;
            case DECODE -> !decode(about.frame(), body) && feed.gap(now);
        };
    }

    /** False when the frame is lost and what follows it is of no use. */
    private boolean decode(long number, byte[] body) throws Problem {
        if (config == null) return false;
        try {
            if (decoder == null) {
                VideoConfig shape = config;
                shown = 0;
                decoder = new VideoDecoder(shape, header, surface, at -> onShown(shape, at));
            }
            return decoder.feed(number, body);
        } catch (IllegalStateException broken) {
            boolean passes = broken instanceof CodecException how && how.isTransient();
            if (passes) return false;
            Log.w(TAG, "the decoder broke", broken);
            dropDecoder();
            boolean mayRecover = !(broken instanceof CodecException how) || how.isRecoverable();
            if (!mayRecover || ++brokenOnes > MOST_BROKEN) throw new Problem("no_decoder");
            return false;
        }
    }

    /** On the decoder's thread. */
    private void onShown(VideoConfig shape, long number) {
        boolean isFirst = shown == 0;
        shown = number;
        if (!isFirst) return;
        brokenOnes = 0;
        tell(() -> listener.changed(shape.width(), shape.height()));
    }

    private void dropDecoder() {
        feed.startOver();
        if (decoder != null) decoder.release();
        decoder = null;
    }
}
