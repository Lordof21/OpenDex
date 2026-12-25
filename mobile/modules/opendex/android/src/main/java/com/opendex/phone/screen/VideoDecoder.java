package com.opendex.phone.screen;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecInfo.CodecCapabilities;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.os.Build;
import android.util.Log;
import android.view.Surface;
import androidx.annotation.Nullable;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Problem;
import com.opendex.phone.link.Wire.VideoConfig;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.function.LongConsumer;

/**
 * One run of the phone's decoder, for one size and one surface. Whoever has the frames calls {@link #feed}; a thread
 * of its own puts what comes out on the glass: the last frame before a still picture must not wait for the next.
 */
public final class VideoDecoder {
    private static final String TAG = "OpenDeXVideo";
    private static final String H264 = MediaFormat.MIMETYPE_VIDEO_AVC;
    private static final String HEVC = MediaFormat.MIMETYPE_VIDEO_HEVC;
    private static final long FEED_US = 10_000;
    private static final long LOOK_US = 100_000;
    private static final long END_MS = 500;
    /** The decoder keeps of a frame only its time, so that carries the number, as at 60 frames a second. */
    private static final long STEP_US = 16_667;

    private final MediaCodec codec;
    private final LongConsumer shown;
    private final Thread output = new Thread(this::show, "opendex-video-out");
    @Nullable private volatile IllegalStateException broken;
    private volatile boolean isOver;

    /** The names of `view.open`. H.264 is always there, HEVC only when the phone's hardware decodes it. */
    public static List<String> codecs() {
        return hardware(HEVC) == null ? List.of("h264") : List.of("h264", "hevc");
    }

    /**
     * {@code header} is the body of a video configuration. {@code shown} hears the number of each frame that goes on
     * the glass, on the thread that put it there.
     *
     * @throws Problem {@code no_decoder}
     */
    VideoDecoder(VideoConfig config, byte[] header, Surface surface, LongConsumer shown) throws Problem {
        this.shown = shown;
        String type = config.hevc() ? HEVC : H264;
        MediaFormat plain = MediaFormat.createVideoFormat(type, config.width(), config.height());
        plain.setByteBuffer("csd-0", ByteBuffer.wrap(
            header, Wire.VIDEO_CONFIG_HEADER, header.length - Wire.VIDEO_CONFIG_HEADER).slice());
        plain.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, config.width() * config.height());
        codec = start(type, plain, surface);
        output.start();
    }

    /** At once and without waiting for a second frame, if the decoder knows how. Some refuse the mere question. */
    private static MediaCodec start(String type, MediaFormat plain, Surface surface) throws Problem {
        MediaCodecInfo hardware = hardware(type);
        MediaFormat fast = new MediaFormat(plain);
        fast.setInteger(MediaFormat.KEY_PRIORITY, 0);
        fast.setInteger(MediaFormat.KEY_OPERATING_RATE, Short.MAX_VALUE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hardware != null
                && hardware.getCapabilitiesForType(type).isFeatureSupported(CodecCapabilities.FEATURE_LowLatency)) {
            fast.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
        }
        for (MediaFormat format : List.of(fast, plain)) {
            MediaCodec codec = null;
            try {
                codec = hardware != null
                    ? MediaCodec.createByCodecName(hardware.getName()) : MediaCodec.createDecoderByType(type);
                codec.configure(format, surface, null, 0);
                codec.start();
                return codec;
            } catch (IOException | IllegalArgumentException | IllegalStateException refused) {
                Log.w(TAG, "a decoder refused its format", refused);
                if (codec != null) codec.release();
            }
        }
        throw new Problem("no_decoder");
    }

    @Nullable
    private static MediaCodecInfo hardware(String type) {
        for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (!info.isEncoder() && info.isHardwareAccelerated() && List.of(info.getSupportedTypes()).contains(type)) {
                return info;
            }
        }
        return null;
    }

    /**
     * {@code body} is that of a video frame. False when the decoder had no room for it.
     *
     * @throws IllegalStateException the decoder has failed, here or on the way out; {@link MediaCodec.CodecException}
     *     says how badly
     */
    boolean feed(long number, byte[] body) {
        IllegalStateException before = broken;
        if (before != null) throw before;
        int index = codec.dequeueInputBuffer(FEED_US);
        if (index < 0) return false;
        ByteBuffer room = codec.getInputBuffer(index);
        int length = body.length - Wire.VIDEO_HEADER;
        boolean fits = room != null && room.capacity() >= length;
        if (fits) {
            room.clear();
            room.put(body, Wire.VIDEO_HEADER, length);
        }
        codec.queueInputBuffer(index, 0, fits ? length : 0, number * STEP_US, 0);
        return fits;
    }

    /** The newest frame goes on the glass at once; one that a newer one has overtaken is never shown. */
    private void show() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        try {
            while (!isOver) {
                int newest = codec.dequeueOutputBuffer(info, LOOK_US);
                if (newest < 0) continue;   // none, or another format, which a surface learns by itself
                long time = info.presentationTimeUs;
                for (int next; (next = codec.dequeueOutputBuffer(info, 0)) >= 0; newest = next) {
                    codec.releaseOutputBuffer(newest, false);
                    time = info.presentationTimeUs;
                }
                codec.releaseOutputBuffer(newest, true);
                shown.accept(time / STEP_US);
            }
        } catch (IllegalStateException failed) {
            if (!isOver) broken = failed;
        }
    }

    /** Afterwards the surface is free for the next one and still shows the last frame. Waits half a second at most. */
    void release() {
        isOver = true;
        Thread end = new Thread(codec::release, "opendex-video-end");
        end.start();
        try {
            end.join(END_MS);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
        if (end.isAlive()) Log.w(TAG, "a decoder does not end");
    }
}
