package com.opendex.phone.link;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The PCs that this phone is paired with. One small file, encrypted with a key that never leaves the phone's keystore.
 * A file that cannot be read counts as no pairing: nothing is ever stored in the clear instead. Reads and writes the
 * disk, so not for the UI thread.
 */
public final class PairStore {
    /** {@code key} is the 32 bytes that both ends prove to hold. {@code seen} is wall-clock milliseconds. */
    public record Pair(
        String pc, String name, byte[] key, String endpoint, List<String> addrs, List<String> macs, String broadcast,
        boolean wired, long seen, boolean valid) {

        Pair seenNow(boolean isValid) {
            long now = System.currentTimeMillis();
            return new Pair(pc, name, key, endpoint, addrs, macs, broadcast, wired, now, isValid);
        }

        /** A record would print the key. */
        @NonNull
        @Override
        public String toString() {
            return "Pair";
        }
    }

    private static final String TAG = "OpenDeXPairs";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_NAME = "opendex-pairs";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV = 12;
    private static final int TAG_BITS = 128;
    private static final int MOST = 5;

    private final AtomicFile file;
    private String phone;
    private String current = "";
    private final List<Pair> pairs = new ArrayList<>();

    PairStore(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "pairs"));
        load();
    }

    /** This phone's number, 16 hex digits. Made once. */
    public synchronized String phoneId() {
        return phone;
    }

    public synchronized List<Pair> list() {
        return List.copyOf(pairs);
    }

    @Nullable
    public synchronized Pair current() {
        return find(current);
    }

    public synchronized void select(String pc) throws IOException {
        if (find(pc) != null) change(() -> current = pc);
    }

    /** Stores a pairing and makes it the current one. A sixth one replaces the PC that was away the longest. */
    public synchronized void add(Pair pair) throws IOException {
        change(() -> {
            pairs.removeIf(old -> old.pc().equals(pair.pc()));
            if (pairs.size() == MOST) pairs.remove(oldest());
            pairs.add(pair);
            current = pair.pc();
        });
    }

    /** What the PC said about itself in {@code ready}. The key is never touched. */
    synchronized void update(String pc, JSONObject ready) {
        Pair old = find(pc);
        if (old == null) return;
        JSONObject wol = ready.optJSONObject("wol");
        JSONObject state = ready.optJSONObject("state");
        replace(new Pair(pc, ready.optString("pc_name", old.name()), old.key(),
            ready.optString("endpoint", old.endpoint()), texts(ready.optJSONArray("addrs"), old.addrs()),
            texts(wol == null ? null : wol.optJSONArray("mac"), old.macs()),
            wol == null ? old.broadcast() : wol.optString("broadcast", old.broadcast()),
            state != null && state.optBoolean("wired", old.wired()), 0, true).seenNow(true));
    }

    /** The PC does not know this phone any more. The record stays, so that the screen can name the PC. */
    synchronized void invalidate(String pc) {
        Pair old = find(pc);
        if (old != null && old.valid()) replace(old.seenNow(false));
    }

    public synchronized void remove(String pc) throws IOException {
        change(() -> {
            pairs.removeIf(pair -> pair.pc().equals(pc));
            if (current.equals(pc)) current = pairs.isEmpty() ? "" : pairs.get(pairs.size() - 1).pc();
        });
    }

    /** What the PC and the user are told and what is stored must be the same: all of it, or nothing. */
    private void change(Runnable change) throws IOException {
        List<Pair> before = List.copyOf(pairs);
        String selected = current;
        change.run();
        try {
            save();
        } catch (IOException failed) {
            pairs.clear();
            pairs.addAll(before);
            current = selected;
            throw failed;
        }
    }

    private void replace(Pair pair) {
        pairs.replaceAll(old -> old.pc().equals(pair.pc()) ? pair : old);
        try {
            save();
        } catch (IOException failed) {   // only the name and the addresses are older than they could be
            Log.w(TAG, "not saved: " + failed.getClass().getSimpleName());
        }
    }

    @Nullable
    private Pair find(String pc) {
        for (Pair pair : pairs) {
            if (pair.pc().equals(pc)) return pair;
        }
        return null;
    }

    private int oldest() {
        int at = 0;
        for (int i = 1; i < pairs.size(); i++) {
            if (pairs.get(i).seen() < pairs.get(at).seen()) at = i;
        }
        return at;
    }

    // --- the file ---

    private void load() {
        try {
            byte[] stored = file.readFully();
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, stored, 0, IV));
            JSONObject all = new JSONObject(new String(cipher.doFinal(stored, IV, stored.length - IV), UTF_8));
            JSONArray list = all.getJSONArray("pairs");
            for (int i = 0; i < list.length(); i++) pairs.add(read(list.getJSONObject(i)));
            current = all.getString("current");
            phone = all.getString("phone");
        } catch (FileNotFoundException first) {
            phone = newPhone();
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException broken) {
            // Some phones lose their keystore with a system update, and its errors are not all checked ones.
            Log.w(TAG, "pairings are not readable, starting without: " + broken.getClass().getSimpleName());
            pairs.clear();
            current = "";
            phone = newPhone();
        }
    }

    private void save() throws IOException {
        FileOutputStream out = null;
        try {
            JSONArray list = new JSONArray();
            for (Pair pair : pairs) list.put(write(pair));
            byte[] plain = new JSONObject().put("phone", phone).put("current", current).put("pairs", list)
                .toString().getBytes(UTF_8);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] sealed = cipher.doFinal(plain);
            out = file.startWrite();
            out.write(cipher.getIV());
            out.write(sealed);
            file.finishWrite(out);
        } catch (GeneralSecurityException | JSONException | IOException | RuntimeException failed) {
            if (out != null) file.failWrite(out);
            throw new IOException("write_failed", failed);
        }
    }

    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        if (store.getKey(KEY_NAME, null) instanceof SecretKey known) return known;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private static String newPhone() {
        byte[] random = new byte[8];
        new SecureRandom().nextBytes(random);
        return Handshake.hex(random);
    }

    private static JSONObject write(Pair pair) throws JSONException {
        return new JSONObject().put("pc", pair.pc()).put("name", pair.name()).put("key", Handshake.hex(pair.key()))
            .put("endpoint", pair.endpoint()).put("addrs", new JSONArray(pair.addrs()))
            .put("macs", new JSONArray(pair.macs())).put("broadcast", pair.broadcast())
            .put("wired", pair.wired()).put("seen", pair.seen()).put("valid", pair.valid());
    }

    private static Pair read(JSONObject one) throws JSONException {
        return new Pair(one.getString("pc"), one.getString("name"), bytes(one.getString("key")),
            one.getString("endpoint"), texts(one.getJSONArray("addrs"), List.of()),
            texts(one.getJSONArray("macs"), List.of()), one.getString("broadcast"),
            one.getBoolean("wired"), one.getLong("seen"), one.getBoolean("valid"));
    }

    /** The texts of {@code list}, or {@code otherwise} when there is no list. */
    public static List<String> texts(@Nullable JSONArray list, List<String> otherwise) {
        if (list == null) return otherwise;
        String[] texts = new String[list.length()];
        Arrays.setAll(texts, list::optString);
        return List.of(texts);
    }

    /** Lower-case hex digits to bytes; the caller has checked them. */
    public static byte[] bytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(hex, 2 * i, 2 * i + 2, 16);
        return bytes;
    }
}
