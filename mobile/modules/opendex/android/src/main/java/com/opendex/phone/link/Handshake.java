package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.US_ASCII;
import static java.nio.charset.StandardCharsets.UTF_8;

import androidx.annotation.Nullable;
import com.opendex.phone.link.Wire.Frame;
import com.opendex.phone.link.Wire.Problem;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Set;
import java.util.function.BooleanSupplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONException;
import org.json.JSONObject;

/** The phone's side of the four handshake messages: both ends prove that they hold the pairing's key. */
final class Handshake {
    private static final Set<String> REFUSALS =
        Set.of("unknown_phone", "busy", "proto_app_old", "proto_pc_old", "pair_closed");
    private static final SecureRandom RANDOM = new SecureRandom();

    private Handshake() {}

    /** Who is calling. {@code key} is null on a line that has already proven both ends; the proofs are then empty. */
    record Caller(String phone, int app, @Nullable byte[] key) {}

    /**
     * Opens {@code channel} and returns the PC's {@code ready}, or for {@code pair} its {@code result}. {@code more} is
     * what {@code hello} says beyond that channel's name, or null. {@code port} is the PC's port. The caller has set a
     * read timeout.
     * A refusal, a wrong proof and a line that ends are a {@link Problem}; after {@code proto_app_old} the streams stay
     * usable for one {@code update.ask}.
     */
    static JSONObject run(
            InputStream in, OutputStream out, Caller caller, int port, String channel, @Nullable JSONObject more)
            throws IOException {
        return run(in, out, caller, port, channel, more, () -> true);
    }

    /** {@code may} is asked before the last step, after which the PC counts this connection as the phone's; false ends it. */
    static JSONObject run(
            InputStream in, OutputStream out, Caller caller, int port, String channel, @Nullable JSONObject more,
            BooleanSupplier may) throws IOException {
        try {
            String ours = nonce();
            JSONObject hello = (more == null ? new JSONObject() : more)
                .put("t", "hello").put("proto", Wire.PROTO).put("proto_min", Wire.PROTO_MIN)
                .put("app", caller.app()).put("phone", caller.phone()).put("ch", channel).put("nonce", ours);
            Wire.writeJson(out, hello);

            JSONObject challenge = expect(in, "challenge");
            String theirs = challenge.getString("nonce");
            String pcs = caller.key() == null ? "" : proof("pc", caller.key(), ours, theirs, port, channel);
            if (!equal(pcs, challenge.getString("proof"))) throw new Problem("bad_proof");   // and nothing more is sent

            if (!may.getAsBoolean()) throw new Problem("lost");
            String own = caller.key() == null ? "" : proof("phone", caller.key(), theirs, ours, port, channel);
            Wire.writeJson(out, new JSONObject().put("t", "auth").put("proof", own));
            return expect(in, channel.equals("pair") ? "result" : "ready");
        } catch (JSONException broken) {
            throw new Problem("bad_frame");
        }
    }

    private static JSONObject expect(InputStream in, String name) throws IOException, JSONException {
        Frame frame = Wire.readFrame(in, null);
        if (frame == null) throw new Problem("lost");
        JSONObject message = Wire.readJson(frame.body());
        String said = message.getString("t");
        if (said.equals("refused")) {
            String code = message.getString("code");
            throw new Problem(REFUSALS.contains(code) ? code : "no_answer");
        }
        if (!said.equals(name)) throw new Problem("bad_frame");
        return message;
    }

    /** What the side called {@code role} answers: {@code theirs} is the other side's nonce, {@code ours} its own. */
    static String proof(String role, byte[] key, String theirs, String ours, int port, String channel) {
        return hex(hmac(key, role + "|" + theirs + "|" + ours + "|" + port + "|" + channel));
    }

    static byte[] hmac(byte[] key, String text) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(text.getBytes(UTF_8));
        } catch (GeneralSecurityException impossible) {   // every Android has HmacSHA256
            throw new IllegalStateException(impossible);
        }
    }

    /** Takes the same time wherever the first difference is. */
    static boolean equal(String expected, String given) {
        return MessageDigest.isEqual(expected.getBytes(US_ASCII), given.getBytes(UTF_8));
    }

    static String nonce() {
        byte[] random = new byte[16];
        RANDOM.nextBytes(random);
        return hex(random);
    }

    static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            text.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        return text.toString();
    }

    /** Lower-case hex digits to bytes; the caller has checked them. */
    static byte[] bytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(hex, 2 * i, 2 * i + 2, 16);
        return bytes;
    }
}
