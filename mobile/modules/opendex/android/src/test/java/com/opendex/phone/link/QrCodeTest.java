package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import com.opendex.phone.link.Wire.Problem;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class QrCodeTest {
    private static JSONObject example() throws Exception {
        Path file = Path.of(System.getProperty("opendex.docs"), "phone_app_vectors.json");
        return new JSONObject(Files.readString(file)).getJSONObject("pairing");
    }

    private static JSONObject text() throws Exception {
        JSONObject example = example();
        return new JSONObject().put("v", 1).put("pc", "fedcba9876543210").put("name", "Masaüstü")
            .put("endpoint", example.getString("pc")).put("code", example.getString("code"))
            .put("addrs", new JSONArray(List.of("192.168.1.20:28120")));
    }

    private static String link(JSONObject text) {
        byte[] bytes = text.toString().getBytes(UTF_8);
        return "opendex://pair?d=" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    @Test
    public void bothScreensShowTheSame() throws Exception {
        JSONObject example = example();
        QrCode qr = QrCode.read(link(text()));
        assertEquals("Masaüstü", qr.name());
        assertEquals(List.of("192.168.1.20:28120"), qr.addrs());
        assertEquals(example.getString("code_proof"), qr.proof(example.getString("phone")));
        assertEquals(example.getString("digits"), qr.digits(example.getString("phone")));
    }

    @Test
    public void theDigitsAreAlwaysFour() {
        QrCode qr = new QrCode("", "b2".repeat(32), List.of(), Handshake.bytes("000102030405060708090a0b0c0d0e0f"));
        assertEquals("0208", qr.digits("0".repeat(63) + "1"));   // and the number behind it does not fit in an int
    }

    private interface Spoil {
        void on(JSONObject text) throws JSONException;
    }

    @Test
    public void whatIsNoPairingLink() throws Exception {
        for (String link : List.of("", "https://example.org", "opendex://pair?d=", "opendex://pair?d=%%%",
                "opendex://pair?d=bm8", "opendex://pair?d=" + "A".repeat(3_000))) {
            assertEquals(link, "bad_message", assertThrows(Problem.class, () -> QrCode.read(link)).code);
        }
        List<Spoil> spoils = List.of(
            text -> text.put("v", 2), text -> text.put("endpoint", "b2"), text -> text.put("code", "00"),
            text -> text.put("addrs", new JSONArray()), text -> text.put("addrs", new JSONArray(List.of("pc.example"))),
            text -> text.put("addrs", new JSONArray(Collections.nCopies(5, "10.0.0.1:1"))),
            text -> text.put("name", "x".repeat(61)), text -> text.remove("code"));
        for (Spoil spoil : spoils) {
            JSONObject text = text();
            spoil.on(text);
            assertEquals(text.toString(), "bad_message",
                assertThrows(Problem.class, () -> QrCode.read(link(text))).code);
        }
    }
}
