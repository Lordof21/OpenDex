package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;

import com.opendex.phone.link.Wire.Problem;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the QR code on the PC's screen says. Any app and any web page can open such a link, so nothing in it is
 * believed: the PC has to prove its endpoint, and the person there has to agree.
 */
record QrCode(String name, String endpoint, List<String> addrs, byte[] code) {
    private static final String START = "opendex://pair?d=";
    private static final int LONGEST = 2_000;
    private static final Pattern HEX_64 = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern HEX_32 = Pattern.compile("[0-9a-f]{32}");

    /** @throws Problem {@code bad_message} when it is no pairing link, or one of a later version */
    static QrCode read(String url) throws Problem {
        try {
            if (!url.startsWith(START) || url.length() > LONGEST) throw new Problem("bad_message");
            byte[] text = Base64.getUrlDecoder().decode(url.substring(START.length()));
            JSONObject all = new JSONObject(new String(text, UTF_8));
            String name = all.getString("name");
            String endpoint = all.getString("endpoint");
            String code = all.getString("code");
            List<String> addrs = Wire.texts(all.getJSONArray("addrs"), List.of());
            boolean fits = all.getInt("v") == 1 && name.length() <= 60 && HEX_64.matcher(endpoint).matches()
                && HEX_32.matcher(code).matches() && !addrs.isEmpty() && addrs.size() <= 4
                && addrs.stream().allMatch(addr -> Nearby.ipv4(addr) != null);
            if (!fits) throw new Problem("bad_message");
            return new QrCode(name, endpoint, addrs, Handshake.bytes(code));
        } catch (JSONException | IllegalArgumentException nonsense) {
            throw new Problem("bad_message");
        }
    }

    /** Shows the PC that this phone has read the code. {@code own} is this phone's endpoint in hex. */
    String proof(String own) {
        return Handshake.hex(Handshake.hmac(code, "pair|" + own + "|" + endpoint));
    }

    /** The four digits that this phone shows and the person at the PC types. */
    String digits(String own) {
        int number = ByteBuffer.wrap(Handshake.hmac(code, "check|" + own + "|" + endpoint)).getInt();
        return String.format(Locale.ROOT, "%04d", Integer.remainderUnsigned(number, 10_000));
    }
}
