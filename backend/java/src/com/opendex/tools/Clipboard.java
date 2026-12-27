package com.opendex.tools;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PersistableBundle;
import android.system.Os;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The phone's clipboard for OpenDeX's clipboard sync, as the shell. Content travels through files under {@link #DIR} (the PC
 * pushes and pulls them), never through the command line. Only called when the user uses the clipboard feature.
 */
final class Clipboard {

    private static final String DIR = "/data/local/tmp/opendex-clip";
    private static final long LIMIT = 10L * 1024 * 1024;

    private static ClipboardManager manager;

    private static synchronized ClipboardManager manager() throws Exception {
        if (manager == null) {
            ShellContext shell = ShellContext.get();
            if (shell == null) throw new IllegalStateException("no system context");
            // Built around the shell identity: getSystemService() would call the service as "android" from uid 2000.
            // The listener is called on this handler's looper. NOT the main looper: the daemon's main thread runs the accept loop and never
            // Looper.loop(), so a callback posted there would wait for ever (why DisplayEvents and Wifi have a thread of their own too).
            HandlerThread thread = new HandlerThread("OpenDex-Clip");
            thread.setDaemon(true);
            thread.start();
            try {
                manager = ClipboardManager.class.getDeclaredConstructor(Context.class, Handler.class)
                        .newInstance(shell, new Handler(thread.getLooper()));
            } catch (Throwable t) {
                thread.quitSafely();        // a phone that refuses the manager must not keep a thread per attempt
                throw t;
            }
        }
        return manager;
    }

    private static JSONObject answer(String type) {
        return Json.put(new JSONObject(), "type", type);
    }

    private static boolean sensitive(ClipDescription description) {
        PersistableBundle extras = description == null ? null : description.getExtras();
        return extras != null && extras.getBoolean("android.content.extra.IS_SENSITIVE", false);
    }

    private static ClipboardManager.OnPrimaryClipChangedListener listener;
    private static long lastPushed = Long.MIN_VALUE;

    /**
     * `clip_watch on|off`: while on, every change of the primary clip is pushed as clip_changed {stamp, sensitive} — the stamp the PC
     * would otherwise ask for once a second. Armed by the PC only while its clipboard feature runs, and only in this process: a
     * restarted daemon starts with it off (the PC arms it again on connecting). `push` in the answer: the listener is registered.
     * One copy can call the listener twice with the same stamp (HyperOS does); only the first is pushed.
     */
    static synchronized JSONObject watch(boolean on) throws Exception {
        if (on && listener == null) {
            ClipboardManager.OnPrimaryClipChangedListener l = () -> {
                try {
                    JSONObject changed = stampJson("clip_changed");
                    long stamp = changed.optLong("stamp");
                    synchronized (Clipboard.class) {
                        if (stamp == lastPushed) return;
                        lastPushed = stamp;
                    }
                    OpenDexDaemon.broadcastEvent(changed);
                } catch (Throwable t) {
                    Log.warn("Clipboard", "clip_changed not sent: " + Json.reason(t));
                }
            };
            manager().addPrimaryClipChangedListener(l);
            listener = l;
            lastPushed = Long.MIN_VALUE;
            Log.info("Clipboard", "primary clip listener registered (push mode)");
        } else if (!on && listener != null) {
            manager().removePrimaryClipChangedListener(listener);
            listener = null;
        }
        JSONObject res = answer("clip_watch");
        Json.put(res, "ok", true);
        return Json.put(res, "push", listener != null);
    }

    private static JSONObject stampJson(String type) throws Exception {
        ClipDescription description = manager().getPrimaryClipDescription();
        JSONObject res = answer(type);
        Json.put(res, "ok", true);
        Json.put(res, "stamp", description == null ? 0L : description.getTimestamp());
        Json.put(res, "sensitive", sensitive(description));
        return res;
    }

    /** When the clipboard last changed, without reading it. */
    static JSONObject stamp() throws Exception {
        return stampJson("clip_stamp");
    }

    /** kind "text" | "image" | "none" | "too_large"; for the first two the content is in `path`. */
    static JSONObject get() throws Exception {
        ClipData clip = manager().getPrimaryClip();
        ClipDescription description = clip == null ? null : clip.getDescription();
        JSONObject res = answer("clip");
        Json.put(res, "ok", true);
        Json.put(res, "stamp", description == null ? 0L : description.getTimestamp());
        Json.put(res, "sensitive", sensitive(description));
        if (clip == null || clip.getItemCount() == 0) return Json.put(res, "kind", "none");
        ClipData.Item item = clip.getItemAt(0);
        Uri uri = item.getUri();
        boolean image = uri != null && description != null && description.hasMimeType("image/*");
        File dir = new File(DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot make " + DIR);
        Os.chmod(DIR, 0700);             // what was copied is for nobody else on the phone
        if (image) {
            File out = new File(dir, "out.img");
            long size;
            try (InputStream in = ShellContext.get().getContentResolver().openInputStream(uri)) {
                if (in == null) return Json.put(res, "kind", "none");
                size = copy(in, out);
            }
            if (size > LIMIT) {
                out.delete();
                return Json.put(res, "kind", "too_large");
            }
            Json.put(res, "path", out.getPath());
            Json.put(res, "size", size);
            return Json.put(res, "kind", "image");
        }
        CharSequence text = item.coerceToText(ShellContext.get());
        if (text == null || text.length() == 0) return Json.put(res, "kind", "none");
        byte[] bytes = text.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > LIMIT) return Json.put(res, "kind", "too_large");
        File out = new File(dir, "out.txt");
        try (OutputStream stream = new FileOutputStream(out)) {
            stream.write(bytes);
        }
        Json.put(res, "path", out.getPath());
        Json.put(res, "size", (long) bytes.length);
        return Json.put(res, "kind", "text");
    }

    /** `text <file>` puts the file's text; `uri <content-uri>` puts a picture another app can be given. */
    static JSONObject set(String kind, String value) throws Exception {
        ClipData clip;
        if ("text".equals(kind)) {
            File file = new File(value);
            if (!file.getCanonicalPath().startsWith(DIR + "/") || file.length() > LIMIT) {
                throw new IOException("refused: " + value);
            }
            byte[] bytes = new byte[(int) file.length()];
            int at = 0;
            try (InputStream in = new FileInputStream(file)) {
                while (at < bytes.length) {
                    int n = in.read(bytes, at, bytes.length - at);
                    if (n < 0) break;
                    at += n;
                }
            }
            clip = ClipData.newPlainText("OpenDeX", new String(bytes, 0, at, StandardCharsets.UTF_8));
        } else if ("uri".equals(kind) && value.startsWith("content://media/")) {
            clip = ClipData.newUri(ShellContext.get().getContentResolver(), "OpenDeX", Uri.parse(value));
        } else {
            throw new IOException("unknown clipboard kind");
        }
        manager().setPrimaryClip(clip);
        ClipDescription description = manager().getPrimaryClipDescription();
        JSONObject res = answer("clip_set");
        Json.put(res, "ok", true);
        return Json.put(res, "stamp", description == null ? 0L : description.getTimestamp());
    }

    private static long copy(InputStream in, File out) throws IOException {
        long total = 0;
        byte[] buffer = new byte[64 * 1024];
        try (OutputStream sink = new FileOutputStream(out)) {
            int n;
            while ((n = in.read(buffer)) > 0 && total <= LIMIT) {
                sink.write(buffer, 0, n);
                total += n;
            }
        }
        return total;
    }
}
