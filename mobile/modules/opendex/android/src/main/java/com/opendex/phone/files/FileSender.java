package com.opendex.phone.files;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.files.Item.State;
import com.opendex.phone.link.Channel;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.PairStore.Pair;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Problem;
import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Brings the outbox to the PC, one item at a time, and goes on where the line was cut (docs/PHONE_APP_PROTOCOL.md,
 * "Files"). While something is on its way it holds the connection, also when the app is not in front. All of it
 * happens on the thread {@code opendex-files}; a public method only leaves work there.
 */
public final class FileSender implements LinkCore.Listener {
    /** Something that an app shares. With {@code uri} a file, without one {@code text} is the content. */
    public record Draft(String kind, @Nullable Uri uri, String name, String mime, String text) {}

    /** What a program on a PC waits for: the number that this has there, and which PC it is. */
    public record Request(String pick, String pc) {}

    /** Called on the thread of the files, so it must be quick. */
    public interface Watcher {
        /** {@code busy}: something is on its way, or the phone still looks for the PC for it. */
        void onFiles(List<Item> items, boolean busy);
    }

    /** Hears once which PC it goes to, which others there are, and the numbers of the new items; or no PC at all. */
    public interface Taken {
        void on(@Nullable Pair pc, List<Pair> all, Set<String> ids);
    }

    private static final String TAG = "OpenDeXFiles";
    /** So long the PC is looked for; then a copy is made, because the right to read the source ends soon. */
    static final long REACH_MS = 3_000;
    private static final long ANSWER_MS = 10_000;
    private static final long TELL_MS = 300;
    private static final int LONGEST_NAME = 200;
    private static final int COURTESY = 4;      // chunks, before it looks whether a finger needs the line
    private static final long COURTESY_MS = 5;
    /** The PC waits no longer for what was chosen. */
    static final long PICK_MS = 120_000;
    /** Not about the file: it waits until the PC wants it. */
    private static final Set<String> LATER = Set.of("permission_off", "pc_locked");

    private record Chosen(String pc, Set<String> ids) {}

    @Nullable private static FileSender instance;

    private final Context app;
    private final LinkCore link;
    private final Handler files;
    private final CopyOnWriteArrayList<Watcher> watchers = new CopyOnWriteArrayList<>();
    private final Runnable unanswered = () -> settle(State.QUEUED, "");
    private final Runnable keep = this::keep;
    private Outbox box;
    @Nullable private volatile Item now;         // written by the thread of the files alone
    @Nullable private Channel channel;
    private boolean again;                       // the one try after a digest that did not fit
    /** By the number of the request: what the PC has not been told yet. */
    private final Map<String, Chosen> chosen = new HashMap<>();
    private boolean isAllowed = true;            // the PC's permission for this phone
    private long told;

    // Written by the link thread
    @Nullable private volatile String pc;        // that is connected
    // By anybody
    @Nullable private volatile String stopped;   // the number of an item that must not go on
    private volatile boolean paused;

    public static synchronized FileSender get(Context context) {
        if (instance == null) instance = new FileSender(context.getApplicationContext());
        return instance;
    }

    private FileSender(Context app) {
        this.app = app;
        link = LinkCore.get(app);
        HandlerThread thread = new HandlerThread("opendex-files", android.os.Process.THREAD_PRIORITY_BACKGROUND);
        thread.start();
        files = new Handler(thread.getLooper());
        files.post(() -> {
            box = new Outbox(app);
            box.sweep();
        });
        link.addListener(this);
        files.post(() -> {                       // it may have been connected before anybody asked for us
            try {
                JSONObject before = link.snapshot();
                if (!before.isNull("link")) onLink(before.getString("link"));
                if (!before.isNull("state")) onMessage(before.getString("state"));
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        });
    }

    // --- from other threads ---

    /** OpenDeX does not replace the app in the middle of a file. */
    public boolean isSending() {
        return now != null;
    }

    /** From now on; twice is the same as once. */
    public void watch(Watcher watcher) {
        watchers.addIfAbsent(watcher);
        files.post(this::tell);
    }

    public void unwatch(Watcher watcher) {
        watchers.remove(watcher);
    }

    /** {@code request}: the drafts are the answer to it, and so is none at all. It goes to its PC, not to the last used. */
    public void send(List<Draft> drafts, @Nullable Request request, Taken taken) {
        paused = false;
        files.post(() -> {
            Pair target;
            List<Pair> all;
            try {
                target = link.current();
                all = link.pairs();
                if (request != null) {
                    all = all.stream().filter(pair -> pair.pc().equals(request.pc())).toList();
                    target = all.isEmpty() ? null : all.get(0);
                    if (target != null) link.usePc(target.pc());
                }
            } catch (IOException slow) {
                target = null;
                all = List.of();
            }
            if (target == null) {
                taken.on(null, all, Set.of());
                return;
            }
            Set<String> ids = new LinkedHashSet<>();
            for (Draft draft : drafts) {
                Item item = itemOf(draft, target.pc(), request == null ? "" : request.pick());
                ids.add(item.id());
                box.add(item);
            }
            taken.on(target, all, ids);
            if (request != null) {
                chosen.put(request.pick(), new Chosen(target.pc(), ids));
                files.postDelayed(() -> {
                    if (chosen.remove(request.pick()) != null) hold();
                }, PICK_MS);
            }
            next();
        });
    }

    /** The user means another PC: what has not left yet goes there. */
    public void aim(String other, Set<String> ids) {
        files.post(() -> {
            for (Item item : box.list()) {
                if (ids.contains(item.id()) && !item.isOver()) box.put(item.to(other));
            }
            link.usePc(other);
            next();
        });
    }

    /** {@code retry}: whatever kept it, now to the current PC. {@code cancel} forgets it. */
    public void act(String action, String id) {
        if (action.equals("cancel")) stopped = id;
        files.post(() -> {
            Item item = box.find(id);
            if (item == null) return;
            if (action.equals("cancel")) {
                link.send(Wire.message("file.cancel", "file", id));
                if (now != null && now.id().equals(id)) settle(State.FAILED, "");
                box.remove(id);
                tell();
                hold();
            } else if (item.state() == State.ASK || item.state() == State.FAILED) {
                try {
                    Pair current = link.current();
                    box.put((current == null ? item : item.to(current.pc())).now(State.QUEUED));
                } catch (IOException slow) {
                    box.put(item.now(State.QUEUED));
                }
                next();
            }
        });
    }

    public void cancelCurrent() {
        files.post(() -> {
            if (now != null) act("cancel", now.id());
        });
    }

    /** Android gives this no more time today. */
    public void pause() {
        paused = true;
        files.post(() -> {
            settle(State.QUEUED, "");
            keep();
        });
    }

    /** The app is in front again. */
    public void resume() {
        if (!paused) return;
        paused = false;
        files.post(this::next);
    }

    /** What the screens show. */
    public static String json(List<Item> items) {
        try {
            JSONArray list = new JSONArray();
            for (Item item : items) list.put(item.json(false));
            return list.toString();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    // --- from the connection, on its thread ---

    @Override
    public void onLink(String json) {
        try {
            JSONObject said = new JSONObject(json);
            boolean isThere = said.getString("link").equals("CONNECTED");
            String id = isThere ? said.getJSONObject("pc").getString("id") : null;
            if (Objects.equals(id, pc)) return;
            pc = id;
            files.post(isThere ? this::next : this::cut);
        } catch (JSONException ours) {
            throw new IllegalStateException(ours);
        }
    }

    @Override
    public void onMessage(String json) {
        try {
            JSONObject message = new JSONObject(json);
            JSONObject state = message.optString("t").equals("ready") ? message.optJSONObject("state") : message;
            if (state != null && state.has("control")) {
                boolean on = state.getString("control").equals("on");
                files.post(() -> {
                    boolean wasAllowed = isAllowed;
                    isAllowed = on;
                    if (on && !wasAllowed) next();
                });
            } else if (message.optString("t").startsWith("file.")) {
                files.post(() -> answered(message));
            } else if (message.optString("t").equals("pick") && link.isInFront()) {
                String asking = pc;              // when the app is not in front, the PC opens it over adb
                if (asking != null) PickActivity.open(app, message, asking);
            }
        } catch (JSONException ours) {
            Log.w(TAG, "a message without its fields");
        }
    }

    // --- the thread of the files ---

    /** New work: the line is held and looked for, and after a while a copy has to do. */
    private void cut() {
        if (now != null) settle(State.QUEUED, "");
        else next();
    }

    /** Sends what the connected PC may have, and gives the rest a little time before it is copied. */
    private void next() {
        String there = pc;
        if (there != null) tellChosen(there);    // before the files, so that the PC knows how many to wait for
        if (now == null && there != null && isAllowed && !paused) {
            now = box.next(there);
            if (now != null) offer();
        }
        files.removeCallbacks(keep);
        for (Item item : box.list()) {
            if (!mustBeKept(item)) continue;
            files.postDelayed(keep, REACH_MS);
            break;
        }
        tell();
        hold();
    }

    private void tellChosen(String there) {
        chosen.entrySet().removeIf(entry -> {
            if (!entry.getValue().pc().equals(there)) return false;
            JSONArray ids = new JSONArray(entry.getValue().ids());
            link.send(Wire.message("pick.done", "pick", entry.getKey(), "files", ids));
            return true;
        });
    }

    /** It waits for a PC that is not there, on a right to read that will not last. */
    private boolean mustBeKept(Item item) {
        return item.state() == State.QUEUED && !item.copied() && !canGo(item);
    }

    private boolean canGo(Item item) {
        return item.state() == State.QUEUED && item.pc().equals(pc) && isAllowed && !paused;
    }

    private void offer() {
        stopped = null;
        if (now.size() < 0) now = copied(now);   // whoever shares it does not know how long it is
        if (now.isOver()) {
            settle(State.FAILED, now.code());
            return;
        }
        now = now.now(State.SENDING);
        box.put(now);
        JSONObject offer = Wire.message("file.offer", "file", now.id(), "name", now.name(), "size", now.size(),
            "mime", now.mime(), "kind", now.kind());
        try {
            if (!now.pick().isEmpty()) offer.put("pick", now.pick());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        link.send(offer);
        files.postDelayed(unanswered, ANSWER_MS);
    }

    private void answered(JSONObject message) {
        if (now == null || !now.id().equals(message.optString("file"))) return;
        files.removeCallbacks(unanswered);
        switch (message.optString("t")) {
            case "file.accept" -> stream(message.optLong("offset"));
            case "file.state" -> {
                String code = message.optString("code");
                if (message.optString("state").equals("done")) {
                    settle(State.DONE, "");
                } else if (LATER.contains(code)) {
                    isAllowed = !code.equals("permission_off");
                    settle(State.QUEUED, "");
                } else if (code.equals("hash_mismatch") && !again) {
                    again = true;
                    offer();
                } else {
                    settle(State.FAILED, code);
                }
            }
            default -> { }
        }
    }

    /** What the PC has already is read all the same: the digest covers the whole file. */
    private void stream(long offset) {
        MessageDigest digest = sha256();
        byte[] chunk = new byte[Wire.FILE_LIMIT];
        String id = now.id();
        try (InputStream in = open(now)) {
            channel = link.openChannel("file", new JSONObject().put("file", id));
            int turn = 0;
            for (long at = 0; at < now.size(); ) {
                if (id.equals(stopped) || paused || pc == null) throw new Problem("lost");
                boolean isThere = at < offset;
                int count = read(in, chunk, (int) Math.min(chunk.length, (isThere ? offset : now.size()) - at));
                digest.update(chunk, 0, count);
                if (!isThere) channel.write(Wire.FILE_CHUNK, chunk, count);
                at += count;
                now = now.at(at);
                box.progress(now);
                if (SystemClock.uptimeMillis() - told > TELL_MS) tell();
                if (++turn % COURTESY == 0 && link.isMoving()) SystemClock.sleep(COURTESY_MS);
            }
            channel.write(Wire.FILE_END, digest.digest(), 32);
            files.postDelayed(unanswered, ANSWER_MS);     // the channel stays open until the PC has said its word
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        } catch (IOException problem) {
            String code = codeOf(problem);
            if (code.equals("source_lost")) settle(State.FAILED, code);
            else settle(State.QUEUED, "");
        }
    }

    /** The current item is over, or waits again; then comes the next one. */
    private void settle(State state, String code) {
        files.removeCallbacks(unanswered);
        if (channel != null) link.close(channel);
        channel = null;
        Item item = now;
        now = null;
        if (item == null) return;
        if (state != State.QUEUED) again = false;
        box.put(item.now(state, code));
        // After a line that broke there is a moment until the link knows; a new offer would only be lost.
        if (state == State.QUEUED) files.postDelayed(this::next, 1_000);
        else next();
        tell();
    }

    /** The right to read a source ends with the app that shared it, so what has to wait is copied. */
    private void keep() {
        for (Item item : box.list()) {           // the user hears at once of what has no room, and not after the rest
            if (mustBeKept(item) && box.isTooLarge(item.size())) box.put(item.now(State.FAILED, "phone_full"));
        }
        tell();
        for (Item item : box.list()) {
            if (mustBeKept(item)) box.put(copied(item));
        }
        next();
    }

    private Item copied(Item item) {
        try {
            return box.keep(item, open(item));
        } catch (IOException problem) {
            String code = codeOf(problem);
            return item.now(State.FAILED, code.equals("no_space") ? "phone_full" : "source_lost");
        }
    }

    private void hold() {
        link.setBusy(isBusy());
    }

    private boolean isBusy() {
        if (now != null || !chosen.isEmpty()) return true;
        for (Item item : box.list()) {
            if (canGo(item) || mustBeKept(item)) return true;
        }
        return false;
    }

    private void tell() {
        told = SystemClock.uptimeMillis();
        List<Item> items = box.list();
        boolean busy = isBusy();
        for (Watcher watcher : watchers) watcher.onFiles(items, busy);
    }

    // --- sources ---

    private Item itemOf(Draft draft, String pc, String pick) {
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        String name = draft.name();
        long size = draft.text().getBytes(UTF_8).length;
        String source = draft.text();
        if (draft.uri() != null) {
            source = draft.uri().toString();
            size = -1;
            String[] wanted = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            try (Cursor row = app.getContentResolver().query(draft.uri(), wanted, null, null, null)) {
                if (row != null && row.moveToFirst()) {
                    int named = row.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int sized = row.getColumnIndex(OpenableColumns.SIZE);
                    String said = named < 0 ? null : row.getString(named);
                    if (said != null && !said.isBlank()) name = said;
                    if (sized >= 0 && !row.isNull(sized)) size = row.getLong(sized);
                }
            } catch (RuntimeException broken) {   // another app's code; the file itself may still be readable
                Log.w(TAG, "a source does not say its name: " + broken.getClass().getSimpleName());
            }
        }
        if (name.codePointCount(0, name.length()) > LONGEST_NAME) {
            // The ending says what it is, so the beginning goes.
            name = name.substring(name.offsetByCodePoints(name.length(), -LONGEST_NAME));
        }
        long time = System.currentTimeMillis();
        return new Item(
            id, pc, name, size, draft.mime(), draft.kind(), source, false, pick, State.QUEUED, "", time, 0);
    }

    private InputStream open(Item item) throws IOException {
        try {
            if (item.copied()) return new FileInputStream(box.copyOf(item.id()));
            if (!item.kind().equals("file")) return new ByteArrayInputStream(item.source().getBytes(UTF_8));
            InputStream in = app.getContentResolver().openInputStream(Uri.parse(item.source()));
            if (in != null) return in;
        } catch (IOException | RuntimeException gone) {
            Log.i(TAG, "a source is gone: " + gone.getClass().getSimpleName());
        }
        throw new Problem("source_lost");
    }

    /** At least one byte: a source that ends early is not the file that was offered. */
    private static int read(InputStream in, byte[] into, int length) throws Problem {
        try {
            int count = in.read(into, 0, length);
            if (count > 0) return count;
        } catch (IOException | RuntimeException broken) {
            Log.i(TAG, "a source broke off: " + broken.getClass().getSimpleName());
        }
        throw new Problem("source_lost");
    }

    private static String codeOf(IOException problem) {
        return problem instanceof Problem known ? known.code : "lost";
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (GeneralSecurityException impossible) {   // every Android has it
            throw new IllegalStateException(impossible);
        }
    }
}
