package com.opendex.phone.door;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.PairStore;
import com.opendex.phone.link.PairStore.Pair;
import com.opendex.phone.link.Wire;
import java.io.IOException;
import java.util.List;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The only place where the PC's adb shell may give this app work. Every other app is turned away, twice: the manifest
 * asks for a permission that only the shell has, and {@link #call} looks at who is calling. The input and the answer
 * are one text, {@code json}: a JSON object in Base64, so that no shell has to quote it.
 */
public final class ShellDoor extends ContentProvider {
    private static final int SHELL_UID = 2000;
    private static final int LARGEST = 64 * 1024;
    private static final Pattern HEX_16 = Pattern.compile("[0-9a-f]{16}");
    private static final Pattern HEX_64 = Pattern.compile("[0-9a-f]{64}");

    /** The input is not what the method expects; the answer never repeats it. */
    private static final class Refused extends Exception {
        final String code;

        Refused(String code) {
            super(code);
            this.code = code;
        }
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @NonNull
    @Override
    public Bundle call(@NonNull String method, @Nullable String argument, @Nullable Bundle extras) {
        int caller = Binder.getCallingUid();
        if (caller != SHELL_UID && caller != Process.ROOT_UID) throw new SecurityException("only for adb");
        JSONObject answer;
        try {
            JSONObject given = read(extras);
            LinkCore link = LinkCore.get(context());
            answer = switch (method) {
                case "pair" -> pair(link, given);
                case "unpair" -> unpair(link, given);
                case "state" -> state(link);
                default -> throw new Refused("bad_message");
            };
            answer.put("ok", true);
        } catch (Refused refused) {
            answer = failed(refused.code);
        } catch (JSONException broken) {
            answer = failed("bad_message");
        } catch (IOException notStored) {
            answer = failed("write_failed");
        }
        Bundle result = new Bundle();
        result.putString("json", Base64.encodeToString(answer.toString().getBytes(UTF_8), Base64.NO_WRAP));
        return result;
    }

    private static JSONObject read(@Nullable Bundle extras) throws JSONException, Refused {
        String text = extras == null ? null : extras.getString("json");
        if (text == null) return new JSONObject();
        if (text.length() > LARGEST) throw new Refused("bad_message");
        try {
            return new JSONObject(new String(Base64.decode(text, Base64.DEFAULT), UTF_8));
        } catch (IllegalArgumentException noBase64) {
            throw new Refused("bad_message");
        }
    }

    /** {@code pc, name, link_key, endpoint, addrs, mac, broadcast} in; this phone's number and version out. */
    private JSONObject pair(LinkCore link, JSONObject given) throws JSONException, IOException, Refused {
        String pc = given.getString("pc");
        String name = given.getString("name");
        String key = given.getString("link_key");
        String endpoint = given.optString("endpoint");
        if (!HEX_16.matcher(pc).matches() || !HEX_64.matcher(key).matches() || name.length() > 60
                || !endpoint.isEmpty() && !HEX_64.matcher(endpoint).matches()) {
            throw new Refused("bad_message");
        }
        link.pair(new Pair(pc, name, PairStore.bytes(key), endpoint,
            PairStore.texts(given.optJSONArray("addrs"), List.of()),
            PairStore.texts(given.optJSONArray("mac"), List.of()),
            given.optString("broadcast"), false, System.currentTimeMillis(), true));
        return about(link).put("model", Build.MODEL);
    }

    /** Forgets the PC {@code pc}; without one, all of them: the app is about to be uninstalled. */
    private static JSONObject unpair(LinkCore link, JSONObject given) throws IOException, Refused {
        String pc = given.optString("pc");
        if (!pc.isEmpty() && !HEX_16.matcher(pc).matches()) throw new Refused("bad_message");
        link.forget(pc);
        return new JSONObject();
    }

    /** What the PC may know without a pairing. No key leaves through here. */
    private JSONObject state(LinkCore link) throws JSONException, IOException {
        JSONArray pcs = new JSONArray();
        for (Pair pair : link.pairs()) pcs.put(new JSONObject().put("pc", pair.pc()).put("valid", pair.valid()));
        return about(link).put("pairs", pcs);
    }

    private JSONObject about(LinkCore link) throws JSONException, IOException {
        return new JSONObject().put("phone", link.phoneId()).put("version", link.version())
            .put("proto", Wire.PROTO).put("proto_min", Wire.PROTO_MIN);
    }

    private static JSONObject failed(String code) {
        try {
            return new JSONObject().put("ok", false).put("code", code);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private Context context() {
        Context context = getContext();
        if (context == null) throw new IllegalStateException("not created");
        return context;
    }

    // --- a provider of data this is not ---

    @Nullable
    @Override
    public Cursor query(
            @NonNull Uri uri, @Nullable String[] columns, @Nullable String where, @Nullable String[] values,
            @Nullable String order) {
        throw new UnsupportedOperationException();
    }

    @Nullable
    @Override
    public String getType(@NonNull Uri uri) {
        throw new UnsupportedOperationException();
    }

    @Nullable
    @Override
    public Uri insert(@NonNull Uri uri, @Nullable ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(@NonNull Uri uri, @Nullable String where, @Nullable String[] values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(@NonNull Uri uri, @Nullable ContentValues to, @Nullable String where, @Nullable String[] values) {
        throw new UnsupportedOperationException();
    }
}
