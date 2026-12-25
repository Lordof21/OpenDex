package com.opendex.phone.files;

import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Something on its way to a PC. {@code pc} is the one that it was meant for. {@code source} is a content address, or
 * the text itself; {@code copied} says that the outbox holds the content. {@code pick} is the number of the PC's
 * request that it answers, or empty. {@code time} is when it got its state, {@code sent} counts bytes and is not
 * stored: the PC knows better where to go on.
 */
public record Item(
    String id, String pc, String name, long size, String mime, String kind, String source, boolean copied, String pick,
    State state, String code, long time, long sent) {

    enum State { QUEUED, SENDING, DONE, ASK, FAILED }

    private static final Set<State> OVER = Set.of(State.DONE, State.FAILED);

    boolean isOver() {
        return OVER.contains(state);
    }

    Item now(State next) {
        return now(next, "");
    }

    /** {@code why}: with FAILED, the name of the reason. */
    Item now(State next, String why) {
        return new Item(
            id, pc, name, size, mime, kind, source, copied, pick, next, why, System.currentTimeMillis(), sent);
    }

    Item to(String other) {
        return new Item(id, other, name, size, mime, kind, source, copied, pick, state, code, time, 0);
    }

    Item at(long bytes) {
        return new Item(id, pc, name, size, mime, kind, source, copied, pick, state, code, time, bytes);
    }

    Item kept(long bytes) {
        return new Item(id, pc, name, bytes, mime, kind, source, true, pick, state, code, time, sent);
    }

    /** {@code whole}: for the disk; the screens get neither the address nor a text. */
    JSONObject json(boolean whole) throws JSONException {
        JSONObject json = new JSONObject()
            .put("id", id).put("name", name).put("size", size).put("kind", kind).put("state", state.name())
            .put("code", code).put("time", time);
        if (!whole) return json.put("sent", sent);
        return json.put("pc", pc).put("mime", mime).put("source", source).put("copied", copied)
            .put("pick", pick);
    }

    /** Whatever was being sent when the process ended waits again. */
    static Item of(JSONObject json) throws JSONException {
        State state = State.valueOf(json.getString("state"));
        return new Item(
            json.getString("id"), json.getString("pc"), json.getString("name"), json.getLong("size"),
            json.getString("mime"), json.getString("kind"), json.getString("source"), json.getBoolean("copied"),
            json.optString("pick"), state == State.SENDING ? State.QUEUED : state, json.getString("code"),
            json.getLong("time"), 0);
    }
}
