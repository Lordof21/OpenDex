package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.US_ASCII;
import static java.nio.charset.StandardCharsets.UTF_8;

import androidx.annotation.Nullable;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Frames and binary bodies of docs/PHONE_APP_PROTOCOL.md, the phone's half. No Android class, no clock and no socket:
 * WireTest runs it against docs/phone_app_vectors.json on any JVM. Unsigned 32-bit fields are {@code long} here.
 */
public final class Wire {
    public static final int PROTO = 1;
    public static final int PROTO_MIN = 1;
    static final int[] TCP_PORTS = {28120, 28121, 28122};
    static final int UDP_PORT = 28120;
    public static final int[] PHONE_UDP_PORTS = {28120, 28121, 28122};
    static final String ALPN = "opendex-phone";
    /** With it the PC calls an app that shall come, also from the background. */
    static final String WANTED_ALPN = "opendex-phone/wanted";
    static final String SERVICE = "_opendex-phone._udp";

    static final int JSON_LIMIT = 65_536;
    static final int GREETING_JSON_LIMIT = 2_048;
    static final int VIDEO_LIMIT = 4 * 1024 * 1024;
    static final int IMAGE_LIMIT = 256 * 1024;
    public static final int FILE_LIMIT = 128 * 1024;
    static final int TUNNEL_LIMIT = 64 * 1024;

    static final int GREETING_MS = 3_000;
    static final int REPLY_MS = 5_000;
    static final int SLOW_REPLY_MS = 12_000;
    static final int PING_MS = 1_000;
    static final int SILENCE_MS = 3_000;
    static final int BEAT_MS = 100;
    static final int BEAT_LOST_MS = 300;
    static final int TUNNEL_BEAT_MS = 2_000;
    public static final int VOLUME_PER_S = 20;

    public static final int JSON = 0x01;
    public static final int MOTION = 0x02;
    public static final int TOUCH = 0x03;
    public static final int CURSOR = 0x04;
    public static final int BEAT = 0x05;
    public static final int VIDEO_CONFIG = 0x10;
    public static final int VIDEO_FRAME = 0x11;
    public static final int IMAGE = 0x12;
    public static final int FILE_CHUNK = 0x20;
    public static final int FILE_END = 0x21;
    static final int TUNNEL = 0x30;

    static final int HEAD = 5;
    /** Large enough for every packet that {@link #motion}, {@link #touch} and {@link #beat} build. */
    public static final int PACKET = HEAD + 80;
    /** Where the picture starts in the body of a video frame. */
    public static final int VIDEO_HEADER = 33;

    private Wire() {}

    /** A failure with one of the shared names. */
    public static final class Problem extends IOException {
        public final String code;

        public Problem(String code) {
            super(code);
            this.code = code;
        }
    }

    public record Frame(int kind, byte[] body) {}

    public record Cursor(long seq, int x, int y, int shape, boolean visible) {
        /** Packets may overtake each other. Its number starts over after 2^32. */
        public boolean isAfter(@Nullable Cursor other) {
            return other == null || (int) (seq - other.seq) > 0;
        }
    }

    /** The decoder header starts at {@link #VIDEO_CONFIG_HEADER}. */
    public record VideoConfig(long view, boolean hevc, int width, int height) {}

    public static final int VIDEO_CONFIG_HEADER = 10;

    public record VideoHeader(
        long view, long frame, long timeUs, boolean key, int left, int top, int right, int bottom) {}

    /** The picture itself is the rest of the body, from {@code start} on. */
    public record Image(String slot, boolean png, int start) {}

    // --- frames ---

    /**
     * The next frame, or null once the stream has ended. {@code channel} stays null until the handshake is over: until
     * then only a short JSON message is accepted. The length is judged before memory is reserved.
     */
    @Nullable
    static Frame readFrame(InputStream in, @Nullable String channel) throws IOException {
        DataInputStream data = new DataInputStream(in);
        try {
            int kind = data.readUnsignedByte();
            long size = data.readInt() & 0xFFFFFFFFL;
            boolean expected = channel == null
                ? kind == JSON && size <= GREETING_JSON_LIMIT
                : fromPc(channel, kind);
            if (!expected || !fits(kind, size)) throw new Problem("bad_frame");
            byte[] body = new byte[(int) size];
            data.readFully(body);
            return new Frame(kind, body);
        } catch (EOFException end) {
            return null;
        }
    }

    static JSONObject readJson(byte[] body) throws Problem {
        try {
            String text = UTF_8.newDecoder().decode(ByteBuffer.wrap(body)).toString();
            JSONObject message = new JSONObject(text);
            int name = message.getString("t").length();
            if (name >= 1 && name <= 24) return message;
        } catch (CharacterCodingException | JSONException broken) {
            // falls through: one answer for every kind of broken text
        }
        throw new Problem("bad_frame");
    }

    /** {@code message("ping", "n", 3)}: a name, then fields and values in turn. A field without a value is left out. */
    public static JSONObject message(String name, Object... fields) {
        try {
            JSONObject message = new JSONObject().put("t", name);
            for (int i = 0; i < fields.length; i += 2) message.put((String) fields[i], fields[i + 1]);
            return message;
        } catch (JSONException impossible) {   // only for a null name or a number that is not finite
            throw new IllegalArgumentException(impossible);
        }
    }

    /** The texts of {@code list}, or {@code otherwise} when there is no list. */
    static List<String> texts(@Nullable JSONArray list, List<String> otherwise) {
        if (list == null) return otherwise;
        String[] texts = new String[list.length()];
        Arrays.setAll(texts, list::optString);
        return List.of(texts);
    }

    static void writeJson(OutputStream out, JSONObject message) throws IOException {
        byte[] body = message.toString().getBytes(UTF_8);
        writeRaw(out, JSON, body, body.length);
    }

    /** Header and body leave in one write: a small packet must not become two TCP segments. */
    static void writeRaw(OutputStream out, int kind, byte[] body, int length) throws IOException {
        if (!fits(kind, length)) throw new Problem("bad_frame");
        byte[] frame = new byte[HEAD + length];
        head(frame, kind, length);
        System.arraycopy(body, 0, frame, HEAD, length);
        out.write(frame);
    }

    private static boolean fromPc(String channel, int kind) {
        return switch (channel) {
            case "control" -> kind == JSON || kind == CURSOR || kind == IMAGE;
            case "video" -> kind == VIDEO_CONFIG || kind == VIDEO_FRAME;
            case "pair" -> kind == JSON;
            case "adb" -> kind == TUNNEL;
            default -> false;
        };
    }

    private static boolean fits(int kind, long size) {
        return switch (kind) {
            case JSON -> size >= 2 && size <= JSON_LIMIT;
            case MOTION -> size == 20;
            case TOUCH -> size >= 16 && size <= 80;
            case CURSOR -> size == 10;
            case BEAT -> size == 4;
            case VIDEO_CONFIG -> size >= VIDEO_CONFIG_HEADER && size <= 1_024;
            case VIDEO_FRAME -> size > VIDEO_HEADER && size <= VIDEO_LIMIT;
            case IMAGE -> size >= 4 && size <= IMAGE_LIMIT;
            case FILE_CHUNK -> size >= 1 && size <= FILE_LIMIT;
            case FILE_END -> size == 32;
            case TUNNEL -> size >= 1 && size <= TUNNEL_LIMIT;
            default -> false;
        };
    }

    // --- packets to the PC: written into the caller's array, so that a moving finger creates no garbage ---

    /** Returns the packet's length in {@code out}. A datagram has no length field. */
    static int motion(
            byte[] out, boolean datagram, int mode, boolean last, int gesture, long seq, long time, int x, int y) {
        int at = start(out, datagram, MOTION, 20);
        out[at] = (byte) mode;
        out[at + 1] = (byte) (last ? 1 : 0);
        u16(out, at + 2, gesture);
        u32(out, at + 4, seq);
        u32(out, at + 8, time);
        u32(out, at + 12, x);
        u32(out, at + 16, y);
        return at + 20;
    }

    static int beat(byte[] out, boolean datagram, long number) {
        int at = start(out, datagram, BEAT, 4);
        u32(out, at, number);
        return at + 4;
    }

    /** The first {@code count} entries of the four arrays are the fingers. Returns the length, header included. */
    public static int touch(byte[] out, long view, long frame, int count, int[] ids, int[] phases, int[] xs, int[] ys) {
        int at = start(out, false, TOUCH, 10 + 6 * count);
        u32(out, at, view);
        u32(out, at + 4, frame);
        out[at + 8] = (byte) count;
        out[at + 9] = 0;
        at += 10;
        for (int i = 0; i < count; i++, at += 6) {
            out[at] = (byte) ids[i];
            out[at + 1] = (byte) phases[i];
            u16(out, at + 2, xs[i]);
            u16(out, at + 4, ys[i]);
        }
        return at;
    }

    private static int start(byte[] out, boolean datagram, int kind, int length) {
        if (datagram) {
            out[0] = (byte) kind;
            return 1;
        }
        head(out, kind, length);
        return HEAD;
    }

    private static void head(byte[] out, int kind, int length) {
        out[0] = (byte) kind;
        u32(out, 1, length);
    }

    private static void u16(byte[] out, int at, int value) {
        out[at] = (byte) (value >> 8);
        out[at + 1] = (byte) value;
    }

    private static void u32(byte[] out, int at, long value) {
        u16(out, at, (int) (value >> 16));
        u16(out, at + 2, (int) value);
    }

    // --- bodies from the PC: readFrame has already judged their length ---

    static Cursor cursor(byte[] body) {
        ByteBuffer in = ByteBuffer.wrap(body);
        return new Cursor(u32(in), u16(in), u16(in), u8(in), in.get() != 0);
    }

    /** As a packet without a length field; null when it is something else. */
    @Nullable
    static Cursor cursorPacket(byte[] packet) {
        if (packet.length != 11 || packet[0] != CURSOR) return null;
        return cursor(Arrays.copyOfRange(packet, 1, packet.length));
    }

    public static VideoConfig videoConfig(byte[] body) throws Problem {
        ByteBuffer in = ByteBuffer.wrap(body);
        long view = u32(in);
        int codec = u16(in) >> 8;   // the low byte is reserved
        if (codec != 1 && codec != 2) throw new Problem("bad_message");
        return new VideoConfig(view, codec == 2, u16(in), u16(in));
    }

    public static VideoHeader videoHeader(byte[] body) {
        ByteBuffer in = ByteBuffer.wrap(body);
        return new VideoHeader(
            u32(in), u32(in), in.getLong(), (in.get() & 1) != 0, in.getInt(), in.getInt(), in.getInt(), in.getInt());
    }

    static Image image(byte[] body) throws Problem {
        int length = body[0] & 0xFF;
        if (length < 1 || length > 64 || length + 3 > body.length) throw new Problem("bad_frame");
        for (int i = 1; i <= length; i++) {
            if (body[i] < 0) throw new Problem("bad_message");
        }
        int format = body[length + 1];
        if (format != 1 && format != 2) throw new Problem("bad_message");
        return new Image(new String(body, 1, length, US_ASCII), format == 2, length + 2);
    }

    private static int u8(ByteBuffer in) {
        return in.get() & 0xFF;
    }

    private static int u16(ByteBuffer in) {
        return in.getShort() & 0xFFFF;
    }

    private static long u32(ByteBuffer in) {
        return in.getInt() & 0xFFFFFFFFL;
    }
}
