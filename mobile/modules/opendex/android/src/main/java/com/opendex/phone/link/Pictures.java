package com.opendex.phone.link;

import android.util.Log;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/**
 * The pictures that the PC sends, icons and windows that stand still. An image view reads files, so JavaScript gets the
 * name of one. They live as long as the process.
 */
final class Pictures {
    private static final String TAG = "OpenDeXLink";
    private static final int MOST = 100;

    private final File folder;
    /** By slot, the one that came last at the end. */
    private final Map<String, String> files = new LinkedHashMap<>();
    private long number;

    Pictures(File cache) {
        folder = new File(cache, "pictures");
    }

    /** What an earlier process has left. */
    synchronized void clear() {
        File[] old = folder.listFiles();
        if (old != null) for (File file : old) delete(file);
        if (!folder.isDirectory() && !folder.mkdirs()) Log.w(TAG, "no folder for pictures");
    }

    /** The path of the new file, or null when the phone is full: an app without its icon is no reason to stop. */
    @Nullable
    synchronized String store(Wire.Image image, byte[] body) {
        // A new name each time, because an image view does not read the same one twice.
        File file = new File(folder, number++ + (image.png() ? ".png" : ".jpg"));
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(body, image.start(), body.length - image.start());
        } catch (IOException full) {
            Log.w(TAG, "a picture could not be stored");
            delete(file);
            return null;
        }
        String before = files.remove(image.slot());
        if (before == null && files.size() == MOST) before = files.remove(files.keySet().iterator().next());
        if (before != null) delete(new File(before));
        files.put(image.slot(), file.getPath());
        return file.getPath();
    }

    /** Slot and path, for a JavaScript that has been loaded anew. */
    synchronized JSONObject paths() {
        return new JSONObject(files);
    }

    private static void delete(File file) {
        if (!file.delete()) Log.w(TAG, "a picture could not be deleted");
    }
}
