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
import com.opendex.phone.files.Arrivals;
import com.opendex.phone.files.FileSender;
import com.opendex.phone.files.Notices;
import com.opendex.phone.keys.OpenDexKeyboard;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.PairStore.Pair;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Problem;
import com.opendex.phone.reply.ReplyListener;
import com.opendex.phone.system.LiveNotice;
import com.opendex.phone.system.WindowModes;
import java.io.IOException;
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
    private static final int LONGEST_REPLY = 4_000;
    private static final int LONGEST_TYPED = 200;
    private static final Pattern HEX_16 = Pattern.compile("[0-9a-f]{16}");
    private static final Pattern HEX_32 = Pattern.compile("[0-9a-f]{32}");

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
                case "setting" -> setting(given);
                case "arrived" -> arrived(given);
                case "reply" -> reply(given);
                case "type" -> type(given);
                default -> throw new Problem("bad_message");
            };
            answer.put("ok", true);
        } catch (Problem refused) {   // the answer never repeats the input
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

    private static JSONObject read(@Nullable Bundle extras) throws JSONException, Problem {
        String text = extras == null ? null : extras.getString("json");
        if (text == null) return new JSONObject();
        if (text.length() > LARGEST) throw new Problem("bad_message");
        try {
            return new JSONObject(new String(Base64.decode(text, Base64.DEFAULT), UTF_8));
        } catch (IllegalArgumentException noBase64) {
            throw new Problem("bad_message");
        }
    }

    /** {@code pc, name, link_key, endpoint, addrs, mac, broadcast} in; who this phone is out. */
    private JSONObject pair(LinkCore link, JSONObject given) throws JSONException, IOException {
        JSONObject answer = about(link).put("model", Build.MODEL).put("endpoint", link.endpoint());
        link.pair(Pair.of(given));
        return answer;
    }

    /** Forgets the PC {@code pc}; without one, all of them: the app is about to be uninstalled. */
    private static JSONObject unpair(LinkCore link, JSONObject given) throws IOException {
        String pc = given.optString("pc");
        if (!pc.isEmpty() && !HEX_16.matcher(pc).matches()) throw new Problem("bad_message");
        link.forget(pc);
        return new JSONObject();
    }

    /** What the PC may know without a pairing. No key leaves through here. */
    private JSONObject state(LinkCore link) throws JSONException, IOException {
        JSONArray pcs = new JSONArray();
        for (Pair pair : link.pairs()) pcs.put(new JSONObject().put("pc", pair.pc()).put("valid", pair.valid()));
        return about(link).put("pairs", pcs).put("front", link.isInFront())
            .put("sending", FileSender.get(context()).isSending()).put("reply_ready", ReplyListener.ready(context()));
    }

    /** {@code name, uri, mime} of a file that OpenDeX has put on this phone. */
    private JSONObject arrived(JSONObject given) throws JSONException, Problem {
        Arrivals.show(Notices.spoken(context()), given.getString("name"), given.getString("uri"), given.optString("mime"));
        return new JSONObject();
    }

    /**
     * {@code lock_screen}: whether the pad may open over it. Chosen on the PC, because the choice is about the PC.
     * {@code session, pc}: when OpenDeX connected to this phone, in seconds, and the PC's name; 0 when it has ended.
     */
    private JSONObject setting(JSONObject given) throws JSONException {
        WindowModes.allowOverLock(context(), given.getBoolean("lock_screen"));
        if (given.has("session")) LiveNotice.tell(Notices.spoken(context()), given.getLong("session"), given.optString("pc"));
        return new JSONObject();
    }

    /**
     * {@code key, chat_id, chat, text, number} in. Waits for a listener that Android has to bind first, so the caller
     * needs more patience than for the rest.
     */
    private JSONObject reply(JSONObject given) throws JSONException, Problem {
        String text = given.getString("text");
        String number = given.getString("number");
        if (text.isBlank() || text.length() > LONGEST_REPLY || !HEX_32.matcher(number).matches()) {
            throw new Problem("bad_message");
        }
        String code = ReplyListener.reply(
            context(), given.getString("key"), given.optString("chat_id"), given.optString("chat"), text, number);
        if (code != null) throw new Problem(code);
        return new JSONObject();
    }

    /** {@code text, package} in: letters from the PC's keyboard, for the field that the user is in. */
    private static JSONObject type(JSONObject given) throws JSONException, Problem {
        String text = given.getString("text");
        if (text.isEmpty() || text.length() > LONGEST_TYPED) throw new Problem("bad_message");
        String code = OpenDexKeyboard.type(text, given.getString("package"));
        if (code != null) throw new Problem(code);
        return new JSONObject();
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
