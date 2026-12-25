package com.opendex.phone.link;

import android.os.Handler;
import androidx.annotation.Nullable;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** The questions to the PC that wait for their {@code result}. Belongs to the link thread, where every answer comes. */
public final class Requests {
    /** Called once: with the PC's {@code result}, or with one that says {@code timeout}. */
    public interface Answer {
        void on(JSONObject result);
    }

    /** These move a window between two devices, which takes the phone a while. */
    private static final Set<String> SLOW = Set.of("devret.move", "go");

    private final Handler link;
    private final Map<Integer, Answer> waiting = new HashMap<>();
    private int last;

    Requests(Handler link) {
        this.link = link;
    }

    /** Gives {@code message} its number and expects the answer from now on. */
    JSONObject number(JSONObject message, Answer answer) throws JSONException {
        int rid = ++last;
        waiting.put(rid, answer);
        int wait = SLOW.contains(message.optString("t")) ? Wire.SLOW_REPLY_MS : Wire.REPLY_MS;
        link.postDelayed(() -> finish(rid, null), wait);
        return message.put("rid", rid);
    }

    void answered(JSONObject result) {
        finish(result.optInt("rid"), result);
    }

    /** The line is gone and no answer can come any more. The numbers go on: a late answer must not fit a new question. */
    void lost() {
        for (int rid : new ArrayList<>(waiting.keySet())) finish(rid, null);
    }

    private void finish(int rid, @Nullable JSONObject result) {
        Answer answer = waiting.remove(rid);
        if (answer != null) answer.on(result == null ? timeout() : result);   // otherwise too late, or answered twice
    }

    static JSONObject timeout() {
        try {
            return new JSONObject().put("ok", false).put("code", "timeout");
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
