package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.link.Handshake.Caller;
import com.opendex.phone.link.Wire.Frame;
import com.opendex.phone.link.Wire.Problem;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.UnaryOperator;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/** The phone's half of docs/PHONE_APP_PROTOCOL.md, against the examples that the PC reads too. */
public class WireTest {
    private static final JSONObject SHARED = shared();
    private static final String PHONE = "0123456789abcdef";

    private static JSONObject shared() {
        try {
            Path file = Path.of(System.getProperty("opendex.docs"), "phone_app_vectors.json");
            return new JSONObject(Files.readString(file));
        } catch (IOException | JSONException broken) {
            throw new AssertionError(broken);
        }
    }

    // --- frames ---

    @Test
    public void everythingThePcSendsIsReadAsTheExampleSays() throws Exception {
        for (JSONObject example : examples("down")) {
            assertEquals(example.getString("name"), wanted(example), read(example));
        }
    }

    @Test
    public void theBinaryPacketsAreTheExamplesByteForByte() throws Exception {
        int built = 0;
        for (JSONObject example : examples("up")) {
            if (!example.has("hex") || !example.has("expect")) continue;
            JSONObject said = example.getJSONObject("expect");
            byte[] frame = HexFormat.of().parseHex(example.getString("hex"));
            byte[] out = new byte[Wire.PACKET];
            int length = build(said, out, false);
            if (length > 0) {
                assertArrayEquals(example.getString("name"), frame, Arrays.copyOf(out, length));
                built++;
            } else {
                ByteArrayOutputStream stream = new ByteArrayOutputStream();
                byte[] data = HexFormat.of().parseHex(said.getString("data"));
                Wire.writeRaw(stream, frame[0], data, data.length);
                assertArrayEquals(example.getString("name"), frame, stream.toByteArray());
            }
        }
        assertEquals("motion twice, touch twice, beat", 5, built);
    }

    @Test
    public void aDatagramIsTheFrameWithoutItsLength() throws Exception {
        for (JSONObject example : examples("up")) {
            JSONObject said = example.optJSONObject("expect");
            if (said == null || !List.of("motion", "beat").contains(said.optString("type"))) continue;
            byte[] frame = new byte[Wire.PACKET];
            byte[] datagram = new byte[Wire.PACKET];
            int length = build(said, frame, false);
            assertEquals(length - 4, build(said, datagram, true));
            assertEquals(frame[0], datagram[0]);
            assertArrayEquals(Arrays.copyOfRange(frame, 5, length), Arrays.copyOfRange(datagram, 1, length - 4));
        }
    }

    @Test
    public void aStreamThatEndsAnywhereIsNotAnError() throws Exception {
        byte[] whole = HexFormat.of().parseHex(named("cursor").getString("hex"));
        for (int length = 0; length < whole.length; length++) {
            ByteArrayInputStream cut = new ByteArrayInputStream(whole, 0, length);
            assertNull("after " + length + " bytes", Wire.readFrame(cut, "control"));
        }
    }

    @Test
    public void thePointerAlsoComesWithoutALengthField() throws Exception {
        byte[] whole = HexFormat.of().parseHex(named("cursor").getString("hex"));
        byte[] body = Arrays.copyOfRange(whole, 5, whole.length);
        byte[] packet = new byte[1 + body.length];
        packet[0] = Wire.CURSOR;
        System.arraycopy(body, 0, packet, 1, body.length);
        assertEquals(Wire.cursor(body), Wire.cursorPacket(packet));
        assertNull("cut", Wire.cursorPacket(Arrays.copyOf(packet, packet.length - 1)));
        packet[0] = Wire.BEAT;
        assertNull("something else", Wire.cursorPacket(packet));
        assertNull(Wire.cursorPacket(new byte[0]));
    }

    @Test
    public void anOlderPlaceOfThePointerIsKnownByItsNumber() {
        Wire.Cursor first = new Wire.Cursor(0xFFFFFFFFL, 0, 0, 0, true);
        Wire.Cursor second = new Wire.Cursor(0, 0, 0, 0, true);
        assertTrue(first.isAfter(null));
        assertTrue("the number has started over", second.isAfter(first));
        assertFalse(first.isAfter(second));
        assertFalse(first.isAfter(first));
    }

    @Test
    public void aLengthIsRefusedBeforeItsBodyIsAwaited() throws Exception {
        String[][] headers = {
            {"control", "0100010001"}, {"control", "01ffffffff"}, {"control", "7f00000001"},
            {"video", "1100400001"}, {"video", "0100000002"}, {null, "0100000801"}, {null, "040000000a"},
        };
        for (String[] header : headers) {
            PipedOutputStream open = new PipedOutputStream();
            PipedInputStream in = new PipedInputStream(open);
            open.write(HexFormat.of().parseHex(header[1]));
            assertEquals(header[1], "bad_frame", assertThrows(Problem.class, () -> Wire.readFrame(in, header[0])).code);
        }
    }

    @Test
    public void nothingLargerThanTheLimitLeaves() {
        int[][] limits = {{Wire.JSON, Wire.JSON_LIMIT}, {Wire.FILE_CHUNK, Wire.FILE_LIMIT}, {Wire.FILE_END, 32}};
        for (int[] limit : limits) {
            byte[] body = new byte[limit[1] + 1];
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            assertThrows(Problem.class, () -> Wire.writeRaw(out, limit[0], body, body.length));
            assertEquals(0, out.size());
        }
    }

    @Test
    public void textThatIsNotOneNamedObjectIsABadFrame() {
        for (String body : List.of("[]", "{}", "{\"t\":\"\"}", "{\"t\":\"" + "a".repeat(25) + "\"}", "{\"t\":")) {
            assertEquals(body, "bad_frame", assertThrows(Problem.class, () -> Wire.readJson(body.getBytes(UTF_8))).code);
        }
        byte[] latin = {'{', '"', 't', '"', ':', '"', (byte) 0xFF, '"', '}'};
        assertThrows(Problem.class, () -> Wire.readJson(latin));
    }

    @Test
    public void theConstantsAreTheSharedOnes() throws Exception {
        JSONObject wanted = SHARED.getJSONObject("constants");
        JSONObject ours = new JSONObject()
            .put("proto", Wire.PROTO).put("proto_min", Wire.PROTO_MIN).put("udp_port", Wire.UDP_PORT)
            .put("alpn", Wire.ALPN).put("service", Wire.SERVICE)
            .put("json", Wire.JSON_LIMIT).put("greeting_json", Wire.GREETING_JSON_LIMIT)
            .put("video", Wire.VIDEO_LIMIT).put("image", Wire.IMAGE_LIMIT).put("file", Wire.FILE_LIMIT)
            .put("greeting_ms", Wire.GREETING_MS)
            .put("reply_ms", Wire.REPLY_MS).put("slow_reply_ms", Wire.SLOW_REPLY_MS)
            .put("ping_ms", Wire.PING_MS).put("silence_ms", Wire.SILENCE_MS)
            .put("beat_ms", Wire.BEAT_MS).put("beat_lost_ms", Wire.BEAT_LOST_MS).put("volume_per_s", Wire.VOLUME_PER_S);
        JSONArray ports = wanted.getJSONArray("tcp_ports");
        assertEquals(wanted.length(), ours.length() + 2);
        assertEquals(wanted.getJSONArray("phone_udp_ports").toString(), new JSONArray(Wire.PHONE_UDP_PORTS).toString());
        for (String name : names(ours)) assertEquals(name, wanted.get(name), ours.get(name));
        assertEquals(ports.length(), Wire.TCP_PORTS.length);
        for (int i = 0; i < ports.length(); i++) assertEquals(ports.getInt(i), Wire.TCP_PORTS[i]);
    }

    // --- handshake ---

    @Test
    public void theProofsAreTheSharedOnes() throws Exception {
        JSONArray proofs = SHARED.getJSONArray("proofs");
        for (int i = 0; i < proofs.length(); i++) {
            JSONObject p = proofs.getJSONObject(i);
            byte[] key = HexFormat.of().parseHex(p.getString("key"));
            String made = Handshake.proof(p.getString("role"), key, p.getString("theirs"), p.getString("ours"),
                p.getInt("port"), p.getString("channel"));
            assertEquals(p.getString("proof"), made);
            assertTrue(Handshake.equal(made, p.getString("proof")));
            assertFalse(Handshake.equal(made, ""));
        }
        assertTrue(Handshake.nonce().matches("[0-9a-f]{32}"));
        assertNotEquals(Handshake.nonce(), Handshake.nonce());
    }

    @Test
    public void bothSidesProveThemselves() throws Exception {
        Pc pc = new Pc(28120);
        assertEquals("Example PC", pc.greet("control", null).getString("pc_name"));
        assertEquals(PHONE, pc.hello.getString("phone"));
        assertEquals(7, pc.hello.getInt("app"));
        assertFalse(pc.hello.has("view") || pc.hello.has("file"));
        String proof = Handshake.proof("phone", pc.key, Pc.NONCE, pc.hello.getString("nonce"), 28120, "control");
        assertEquals(proof, pc.auth.getString("proof"));
    }

    @Test
    public void aFurtherChannelNamesItsViewOrItsFile() throws Exception {
        Pc video = new Pc(28120);
        video.greet("video", new JSONObject().put("view", 9L));
        assertEquals(9, video.hello.getLong("view"));
        Pc file = new Pc(28120);
        file.greet("file", new JSONObject().put("file", "a1b2c3d4e5f60718"));
        assertEquals("a1b2c3d4e5f60718", file.hello.getString("file"));
    }

    @Test
    public void aRelayFromAnotherPortGetsNoProofFromThePhone() throws Exception {
        Pc pc = new Pc(28121);   // the real PC, reached through a program that sits on 28120
        assertEquals("bad_proof", assertThrows(Problem.class, () -> pc.greet("control", null)).code);
        assertNull("the phone says nothing after a wrong proof", pc.auth);
    }

    @Test
    public void aWirelessLineCarriesEmptyProofs() throws Exception {
        Pc pc = new Pc(0);
        pc.key = null;
        pc.greet("control", null);
        assertEquals("", pc.auth.getString("proof"));
        Pc liar = new Pc(0);
        liar.key = null;
        liar.edit = challenge -> put(challenge, "proof", "ab".repeat(32));
        assertEquals("bad_proof", assertThrows(Problem.class, () -> liar.greet("control", null)).code);
    }

    @Test
    public void aRefusalKeepsItsNameAndAnUnknownOneDoesNotLeakIn() throws Exception {
        String[][] refusals = {{"unknown_phone", "unknown_phone"}, {"busy", "busy"}, {"tired", "no_answer"}};
        for (String[] pair : refusals) {
            Pc pc = new Pc(28120);
            pc.edit = challenge -> put(put(new JSONObject(), "t", "refused"), "code", pair[0]);
            assertEquals(pair[1], assertThrows(Problem.class, () -> pc.greet("control", null)).code);
        }
        Pc late = new Pc(28120);
        late.answer = put(put(put(new JSONObject(), "t", "refused"), "code", "proto_app_old"), "need", "app");
        assertEquals("proto_app_old", assertThrows(Problem.class, () -> late.greet("control", null)).code);
    }

    @Test
    public void nonsenseInsteadOfAChallengeIsABadFrame() throws Exception {
        List<UnaryOperator<JSONObject>> edits = List.of(
            challenge -> put(challenge, "t", "ready"), challenge -> put(challenge, "nonce", null));
        for (UnaryOperator<JSONObject> edit : edits) {
            Pc pc = new Pc(28120);
            pc.edit = edit;
            assertEquals("bad_frame", assertThrows(Problem.class, () -> pc.greet("control", null)).code);
        }
        ByteArrayInputStream silence = new ByteArrayInputStream(new byte[0]);
        Caller caller = new Caller(PHONE, 7, new byte[32]);
        assertEquals("lost", assertThrows(Problem.class,
            () -> Handshake.run(silence, new ByteArrayOutputStream(), caller, 28120, "control", null)).code);
    }

    /** The PC's side of one handshake, on its own thread, with the pieces a test wants to spoil. */
    private static final class Pc {
        static final String NONCE = "ffeeddccbbaa99887766554433221100";
        final int port;
        byte[] key = HexFormat.of().parseHex(SHARED.optJSONArray("proofs").optJSONObject(0).optString("key"));
        UnaryOperator<JSONObject> edit = challenge -> challenge;
        JSONObject answer;
        volatile JSONObject hello;
        volatile JSONObject auth;

        Pc(int port) throws JSONException {
            this.port = port;
            answer = named("ready").getJSONObject("json");
        }

        JSONObject greet(String channel, JSONObject more) throws Exception {
            PipedInputStream toPc = new PipedInputStream(8_192);
            PipedInputStream toPhone = new PipedInputStream(8_192);
            OutputStream phone = flushed(new PipedOutputStream(toPc));
            OutputStream pc = flushed(new PipedOutputStream(toPhone));
            CompletableFuture<Void> side = CompletableFuture.runAsync(() -> {
                try (pc) {
                    hello = Wire.readJson(Wire.readFrame(toPc, null).body());
                    String proof = key == null
                        ? "" : Handshake.proof("pc", key, hello.getString("nonce"), NONCE, port, channel);
                    JSONObject challenge = new JSONObject()
                        .put("t", "challenge").put("proto", 1).put("proto_min", 1)
                        .put("pc", "fedcba9876543210").put("nonce", NONCE).put("proof", proof);
                    Wire.writeJson(pc, edit.apply(challenge));
                    Frame second = Wire.readFrame(toPc, null);
                    if (second == null) return;
                    auth = Wire.readJson(second.body());
                    Wire.writeJson(pc, answer);
                } catch (IOException | JSONException broken) {
                    throw new AssertionError(broken);
                }
            });
            try (phone) {
                Caller caller = new Caller(PHONE, 7, key);
                return Handshake.run(toPhone, phone, caller, port == 0 ? 0 : 28120, channel, more);
            } finally {
                side.get(5, TimeUnit.SECONDS);
            }
        }
    }

    /** A pipe wakes its reader only on flush; a socket needs none. */
    private static OutputStream flushed(PipedOutputStream pipe) {
        return new FilterOutputStream(pipe) {
            @Override
            public void write(byte[] frame) throws IOException {
                pipe.write(frame);
                pipe.flush();
            }
        };
    }

    // --- reading the examples ---

    private static String wanted(JSONObject example) throws JSONException {
        if (example.has("error")) {
            // which JSON fields a message must have is the screens' business: mobile/tests/protocol.test.ts
            return example.has("hex") ? example.getString("error") : "json";
        }
        return example.has("hex") ? sorted(example.getJSONObject("expect")) : "json";
    }

    private static String read(JSONObject example) throws Exception {
        String channel = example.optBoolean("greeting") ? null : example.getString("channel");
        ByteArrayOutputStream json = new ByteArrayOutputStream();
        if (example.has("json")) Wire.writeJson(json, example.getJSONObject("json"));
        byte[] data = example.has("hex") ? HexFormat.of().parseHex(example.getString("hex")) : json.toByteArray();
        try {
            Frame frame = Wire.readFrame(new ByteArrayInputStream(data), channel);
            byte[] body = frame.body();
            JSONObject said = new JSONObject();
            switch (frame.kind()) {
                case Wire.JSON -> {
                    assertEquals(sorted(example.getJSONObject("json")), sorted(Wire.readJson(body)));
                    return "json";
                }
                case Wire.CURSOR -> {
                    Wire.Cursor c = Wire.cursor(body);
                    said.put("type", "cursor").put("seq", c.seq()).put("x", c.x()).put("y", c.y())
                        .put("shape", c.shape()).put("visible", c.visible());
                }
                case Wire.VIDEO_CONFIG -> {
                    Wire.VideoConfig c = Wire.videoConfig(body);
                    said.put("type", "video_config").put("view", c.view()).put("codec", c.hevc() ? "hevc" : "h264")
                        .put("width", c.width()).put("height", c.height()).put("data", rest(body, Wire.VIDEO_CONFIG_HEADER));
                }
                case Wire.VIDEO_FRAME -> {
                    Wire.VideoHeader h = Wire.videoHeader(body);
                    said.put("type", "video_frame").put("view", h.view()).put("frame", h.frame())
                        .put("time", h.timeUs()).put("key", h.key())
                        .put("rect", new JSONArray(List.of(h.left(), h.top(), h.right(), h.bottom())))
                        .put("data", rest(body, Wire.VIDEO_HEADER));
                }
                default -> {
                    Wire.Image image = Wire.image(body);
                    said.put("type", "image").put("slot", image.slot())
                        .put("format", image.png() ? "png" : "jpeg").put("data", rest(body, image.start()));
                }
            }
            return sorted(said);
        } catch (Problem problem) {
            return problem.code;
        }
    }

    private static int build(JSONObject said, byte[] out, boolean datagram) throws JSONException {
        switch (said.getString("type")) {
            case "motion":
                return Wire.motion(out, datagram, said.getInt("mode"), said.getBoolean("last"),
                    said.getInt("gesture"), said.getLong("seq"), said.getLong("time"), said.getInt("x"), said.getInt("y"));
            case "beat":
                return Wire.beat(out, datagram, said.getLong("number"));
            case "touch":
                JSONArray fingers = said.getJSONArray("fingers");
                int[][] parts = new int[4][10];
                for (int i = 0; i < fingers.length(); i++) {
                    JSONObject finger = fingers.getJSONObject(i);
                    int part = 0;
                    for (String name : List.of("id", "phase", "x", "y")) parts[part++][i] = finger.getInt(name);
                }
                return Wire.touch(out, said.getLong("view"), said.getLong("frame"), fingers.length(),
                    parts[0], parts[1], parts[2], parts[3]);
            default:
                return 0;
        }
    }

    private static List<JSONObject> examples(String way) throws JSONException {
        List<JSONObject> found = new ArrayList<>();
        JSONArray all = SHARED.getJSONArray("vectors");
        for (int i = 0; i < all.length(); i++) {
            if (all.getJSONObject(i).getString("dir").equals(way)) found.add(all.getJSONObject(i));
        }
        return found;
    }

    private static JSONObject named(String name) throws JSONException {
        for (JSONObject example : examples("down")) {
            if (example.getString("name").equals(name)) return example;
        }
        throw new AssertionError(name);
    }

    private static String rest(byte[] body, int from) {
        return HexFormat.of().formatHex(body, from, body.length);
    }

    private static JSONObject put(JSONObject object, String name, Object value) {
        try {
            return object.put(name, value);   // null removes the field
        } catch (JSONException broken) {
            throw new AssertionError(broken);
        }
    }

    private static List<String> names(JSONObject object) {
        List<String> names = new ArrayList<>();
        object.keys().forEachRemaining(names::add);
        names.sort(null);
        return names;
    }

    /** The two org.json libraries, Android's and the one on the JVM, order and escape differently. */
    private static String sorted(Object value) throws JSONException {
        if (value instanceof JSONObject object) {
            StringBuilder text = new StringBuilder("{");
            for (String name : names(object)) text.append(name).append(':').append(sorted(object.get(name))).append(',');
            return text.append('}').toString();
        }
        if (value instanceof JSONArray array) {
            StringBuilder text = new StringBuilder("[");
            for (int i = 0; i < array.length(); i++) text.append(sorted(array.get(i))).append(',');
            return text.append(']').toString();
        }
        return value instanceof Number number ? Long.toString(number.longValue()) : String.valueOf(value);
    }
}
