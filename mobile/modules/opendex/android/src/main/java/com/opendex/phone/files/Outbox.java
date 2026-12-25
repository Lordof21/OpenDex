package com.opendex.phone.files;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.files.Item.State;
import com.opendex.phone.link.Wire.Problem;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;

/** What waits for a PC, and for a week what became of it. It survives the app. Only for the thread of the files. */
final class Outbox {
    private static final String TAG = "OpenDeXFiles";
    private static final long ASK_MS = 24 * 3_600_000L;
    private static final long KEEP_MS = 7 * ASK_MS;
    /** Is left free for Android. */
    private static final long ROOM = 200L * 1024 * 1024;

    private final File folder;
    private final AtomicFile file;
    private final List<Item> items = new ArrayList<>();

    Outbox(Context context) {
        folder = new File(context.getFilesDir(), "outbox");
        if (!folder.mkdirs() && !folder.isDirectory()) Log.w(TAG, "no folder for the outbox");
        file = new AtomicFile(new File(folder, "index.json"));
        load();
    }

    List<Item> list() {
        return List.copyOf(items);
    }

    /** The next one for this PC, in the order in which they were shared. */
    @Nullable
    Item next(String pc) {
        for (Item item : items) {
            if (item.state() == State.QUEUED && item.pc().equals(pc)) return item;
        }
        return null;
    }

    @Nullable
    Item find(String id) {
        for (Item item : items) {
            if (item.id().equals(id)) return item;
        }
        return null;
    }

    void add(Item item) {
        items.add(item);
        save();
    }

    /** Takes the place of the item with the same number. A finished one needs no copy any more. */
    void put(Item item) {
        items.replaceAll(old -> old.id().equals(item.id()) ? item : old);
        if (item.state() == State.DONE) copyOf(item.id()).delete();
        save();
    }

    /** As {@link #put} for how far it has come, which is not worth the disk. */
    void progress(Item item) {
        items.replaceAll(old -> old.id().equals(item.id()) ? item : old);
    }

    void remove(String id) {
        items.removeIf(item -> item.id().equals(id));
        copyOf(id).delete();
        save();
    }

    File copyOf(String id) {
        return new File(folder, id);
    }

    /** What would not fit beside {@link #ROOM}. */
    boolean isTooLarge(long size) {
        return size > folder.getUsableSpace() - ROOM;
    }

    /** Reads the whole source. The size that it really has is in the answer. */
    Item keep(Item item, InputStream from) throws IOException {
        File copy = copyOf(item.id());
        try (InputStream in = from; FileOutputStream out = new FileOutputStream(copy)) {
            byte[] buffer = new byte[256 * 1024];
            long size = 0;
            for (int count = in.read(buffer); count >= 0; count = in.read(buffer)) {
                if (isTooLarge(count)) throw new Problem("no_space");
                out.write(buffer, 0, count);
                size += count;
            }
            return item.kept(size);
        } catch (IOException failed) {
            copy.delete();
            throw failed;
        }
    }

    /** After a day the user is asked whether it is still wanted; what is over goes after a week. */
    void sweep() {
        long now = System.currentTimeMillis();
        items.removeIf(item -> item.isOver() && now - item.time() > KEEP_MS);
        items.replaceAll(item ->
            item.state() == State.QUEUED && now - item.time() > ASK_MS ? item.now(State.ASK) : item);
        save();
        File[] files = folder.listFiles((parent, name) -> !name.startsWith("index.json") && find(name) == null);
        if (files != null) for (File orphan : files) orphan.delete();
    }

    private void load() {
        if (!file.getBaseFile().exists()) return;
        try {
            JSONArray stored = new JSONArray(new String(file.readFully(), UTF_8));
            for (int i = 0; i < stored.length(); i++) items.add(Item.of(stored.getJSONObject(i)));
        } catch (IOException | JSONException | IllegalArgumentException broken) {
            Log.w(TAG, "the outbox is not readable: " + broken.getClass().getSimpleName());
            items.clear();
        }
    }

    private void save() {
        FileOutputStream out = null;
        try {
            JSONArray stored = new JSONArray();
            for (Item item : items) stored.put(item.json(true));
            out = file.startWrite();
            out.write(stored.toString().getBytes(UTF_8));
            file.finishWrite(out);
        } catch (IOException | JSONException failed) {   // the list goes on in memory
            if (out != null) file.failWrite(out);
            Log.w(TAG, "the outbox was not stored: " + failed.getClass().getSimpleName());
        }
    }
}
