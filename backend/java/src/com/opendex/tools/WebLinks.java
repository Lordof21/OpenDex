package com.opendex.tools;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The web page a notification stands for — the one an app wrote into its own tap intent ({@code dat=https://…}, or a text
 * extra that is nothing but an https address, e.g. Reddit's COLD_START_DEEPLINK_URL).
 *
 * No list of apps, no list of key names. A candidate is taken only when the notifying app ITSELF handles that address
 * ({@code PackageManager.queryIntentActivities} with the app's package set): a banner image on a CDN
 * ({@code cdn.…/x.png}) is never handled by the app that posted it, a real link always is. Candidates are tried in order;
 * the data address first.
 */
final class WebLinks {
    private WebLinks() {}

    /** Longer than any address worth opening; also bounds what a hostile app can make us carry. */
    static final int MAX_LENGTH = 2048;
    private static final long CACHE_MS = 10 * 60 * 1000L;
    private static final int CACHE_MAX = 512;
    private static final String[] IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"};

    private static final Map<String, long[]> OWNER_CACHE = new HashMap<String, long[]>();   // key -> {answer 0/1, at}

    /** The address to offer for {@code intent}, or null. Every read is guarded: an app's own Parcelable costs a candidate, never the item. */
    static String of(Context context, String pkg, Intent intent) {
        if (context == null || pkg == null || intent == null) return null;
        try {
            List<String> candidates = new ArrayList<String>();
            String data = null;
            try { data = intent.getDataString(); } catch (Throwable ignored) {}
            if (data != null) candidates.add(data);
            Bundle extras = null;
            try { extras = intent.getExtras(); } catch (Throwable ignored) {}
            if (extras != null) {
                for (String key : extras.keySet()) {
                    try {
                        Object value = extras.get(key);
                        if (value instanceof CharSequence) candidates.add(value.toString());
                    } catch (Throwable ignored) {}
                }
            }
            for (String raw : candidates) {
                String url = clean(raw);
                if (url != null && ownedBy(context, pkg, url)) return url;
            }
        } catch (Throwable ignored) {}
        return null;
    }

    /**
     * The address itself or null: the WHOLE value is one https address (no spaces, no embedded JSON/HTML), at most
     * {@link #MAX_LENGTH}, with a host and a real path or query (a bare host says nothing about where to go), not an image.
     */
    static String clean(String raw) {
        if (raw == null) return null;
        String url = raw.trim();
        if (url.length() > MAX_LENGTH || url.length() < 12) return null;
        if (!url.regionMatches(true, 0, "https://", 0, 8)) return null;
        for (int i = 0; i < url.length(); i++) {
            char c = url.charAt(i);
            if (c <= 0x20 || c == 0x7f || c == '"' || c == '<' || c == '>') return null;
        }
        Uri uri;
        try { uri = Uri.parse(url); } catch (Throwable t) { return null; }
        String host = uri.getHost();
        if (host == null || host.indexOf('.') < 0) return null;
        String path = uri.getPath();
        boolean barePath = path == null || path.isEmpty() || "/".equals(path);
        if (barePath && uri.getQuery() == null) return null;
        if (path != null && isImage(path)) return null;
        return url;
    }

    private static boolean isImage(String path) {
        int slash = path.lastIndexOf('/');
        int dot = path.lastIndexOf('.');
        if (dot < 0 || dot < slash) return false;
        String extension = path.substring(dot + 1).toLowerCase(Locale.ROOT);
        for (String image : IMAGE_EXTENSIONS) if (image.equals(extension)) return true;
        return false;
    }

    /** Does {@code pkg} itself open this address? Answered by the package manager, remembered per package + host + first path segment. */
    private static boolean ownedBy(Context context, String pkg, String url) {
        Uri uri = Uri.parse(url);
        String segment = uri.getPathSegments().isEmpty() ? "" : uri.getPathSegments().get(0);
        String key = pkg + "|" + String.valueOf(uri.getHost()).toLowerCase(Locale.ROOT) + "|" + segment;
        long now = System.currentTimeMillis();
        synchronized (OWNER_CACHE) {
            long[] known = OWNER_CACHE.get(key);
            if (known != null && now - known[1] < CACHE_MS) return known[0] == 1;
        }
        boolean owned = false;
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, uri);
            view.addCategory(Intent.CATEGORY_BROWSABLE);
            view.setPackage(pkg);
            PackageManager pm = context.getPackageManager();
            List<ResolveInfo> handlers = pm.queryIntentActivities(view, 0);
            owned = handlers != null && !handlers.isEmpty();
        } catch (Throwable ignored) {}
        synchronized (OWNER_CACHE) {
            if (OWNER_CACHE.size() >= CACHE_MAX) OWNER_CACHE.clear();
            OWNER_CACHE.put(key, new long[] {owned ? 1 : 0, now});
        }
        return owned;
    }
}
