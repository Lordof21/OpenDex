package com.opendex.tools.daemon;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.net.Uri;
import android.util.Base64;

import com.opendex.tools.Log;

import java.io.ByteArrayOutputStream;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static com.opendex.tools.daemon.DaemonState.clients;
import static com.opendex.tools.daemon.DaemonState.getSystemContext;
import static com.opendex.tools.daemon.MediaSessions.triggerInstantMediaBroadcast;

/** Cover art of the playing track: found, decoded and cached per track. */
public final class MediaArtwork {

    private MediaArtwork() {}

    public static final class CachedArt {
        final String trackKey;
        final String base64OrUri;
        CachedArt(String trackKey, String base64OrUri) {
            this.trackKey = trackKey;
            this.base64OrUri = base64OrUri;
        }
    }
    public static final Map<String, CachedArt> artCache = new ConcurrentHashMap<>();
    public static Bitmap extractBitmapFromMetadata(MediaMetadata meta) {
        if (meta == null) return null;
        try {
            Bitmap art = meta.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
            if (art != null && art.getWidth() > 0) return art;

            art = meta.getBitmap(MediaMetadata.METADATA_KEY_ART);
            if (art != null && art.getWidth() > 0) return art;

            art = meta.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
            if (art != null && art.getWidth() > 0) return art;
        } catch (Throwable ignored) {}

        try {
            android.media.MediaDescription desc = meta.getDescription();
            if (desc != null) {
                Bitmap art = desc.getIconBitmap();
                if (art != null && art.getWidth() > 0) return art;
            }
        } catch (Throwable ignored) {}

        try {
            Set<String> keys = meta.keySet();
            if (keys != null) {
                for (String k : keys) {
                    if (k != null) {
                        String lk = k.toLowerCase(java.util.Locale.ROOT);
                        if (lk.contains("art") || lk.contains("icon") || lk.contains("thumb") || lk.contains("picture") || lk.contains("image") || lk.contains("cover")) {
                            try {
                                Bitmap b = meta.getBitmap(k);
                                if (b != null && b.getWidth() > 0) return b;
                            } catch (Throwable ignored) {}
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}

        return null;
    }

    public static String extractUriFromMetadata(MediaMetadata meta) {
        if (meta == null) return null;

        try {
            android.media.MediaDescription desc = meta.getDescription();
            if (desc != null && desc.getIconUri() != null) {
                String u = desc.getIconUri().toString();
                if (u != null && !u.trim().isEmpty()) return u.trim();
            }
        } catch (Throwable ignored) {}

        try {
            CharSequence cs = meta.getText(MediaMetadata.METADATA_KEY_ALBUM_ART_URI);
            if (cs == null) cs = meta.getText(MediaMetadata.METADATA_KEY_ART_URI);
            if (cs == null) cs = meta.getText(MediaMetadata.METADATA_KEY_DISPLAY_ICON_URI);
            if (cs != null && cs.length() > 0) return cs.toString().trim();
        } catch (Throwable ignored) {}

        try {
            Set<String> keys = meta.keySet();
            if (keys != null) {
                for (String k : keys) {
                    if (k != null) {
                        String lk = k.toLowerCase(java.util.Locale.ROOT);
                        if (lk.contains("uri") || lk.contains("url")) {
                            CharSequence cs = meta.getText(k);
                            if (cs != null && cs.length() > 0) {
                                String u = cs.toString().trim();
                                if (!u.isEmpty()) return u;
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}

        return null;
    }

    public static Bitmap decodeUriToBitmap(String uriStr) {
        if (uriStr == null || uriStr.trim().isEmpty()) return null;
        try {
            Uri uri = Uri.parse(uriStr);
            String scheme = uri.getScheme();
            if (scheme == null) return null;

            if ("content".equalsIgnoreCase(scheme) || "android.resource".equalsIgnoreCase(scheme) || "file".equalsIgnoreCase(scheme)) {
                Context ctx = getSystemContext();
                if (ctx != null && ctx.getContentResolver() != null) {
                    try (java.io.InputStream is = ctx.getContentResolver().openInputStream(uri)) {
                        if (is != null) {
                            return BitmapFactory.decodeStream(is);
                        }
                    }
                }
            }
        } catch (Throwable t) {
            Log.warn("Daemon", "Failed to decode URI to Bitmap: " + uriStr + " -> " + t.getMessage());
        }
        return null;
    }

    private static boolean isWeb(String uri) {
        return uri.startsWith("http://") || uri.startsWith("https://");
    }

    private static Bitmap download(String address) {
        try {
            java.net.HttpURLConnection conn = (java.net.HttpURLConnection) new java.net.URL(address).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(3000);
            conn.setInstanceFollowRedirects(true);
            try (java.io.InputStream is = conn.getInputStream()) {
                return BitmapFactory.decodeStream(is);
            }
        } catch (Throwable t) {
            return null;
        }
    }

    /** Covers that are only an address are fetched here, never on the thread that also carries focus, tasks and the screen's timer. */
    private static final ExecutorService downloads = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "OpenDex-Cover");
        t.setDaemon(true);
        return t;
    });
    /** package → the track whose cover is on its way; a newer track's takes its place. */
    private static final Map<String, String> onTheWay = new ConcurrentHashMap<>();

    /** Told to every PC when it is there; the address itself when it cannot be had (the page then tries). */
    private static void fetchCover(String pkg, String trackKey, String address) {
        if (trackKey.equals(onTheWay.put(pkg, trackKey))) return;
        downloads.execute(() -> {
            String cover = bitmapToBase64(download(address));
            if (!onTheWay.remove(pkg, trackKey)) return;
            artCache.put(pkg, new CachedArt(trackKey, cover.isEmpty() ? address : cover));
            triggerInstantMediaBroadcast();
        });
    }

    public static String bitmapToBase64(Bitmap art) {
        if (art == null || art.getWidth() <= 0 || art.getHeight() <= 0) return "";
        try {
            if (art.getWidth() > 512 || art.getHeight() > 512) {
                float r = Math.min(512f / art.getWidth(), 512f / art.getHeight());
                art = Bitmap.createScaledBitmap(art, Math.max(1, Math.round(art.getWidth() * r)), Math.max(1, Math.round(art.getHeight() * r)), true);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            art.compress(Bitmap.CompressFormat.JPEG, 85, baos);
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable t) {
            return "";
        }
    }

    /** Reads a text metadata field, "" when absent. */
    public static String metaText(MediaMetadata meta, String key) {
        try {
            CharSequence v = meta != null ? meta.getText(key) : null;
            return v != null ? v.toString() : "";
        } catch (Throwable t) {
            return "";
        }
    }

    /**
     * Stable identity of the CURRENT track: package + MEDIA_ID + title + artist + duration. The cover cache and the
     * wire protocol (`track_id`) are keyed by this, so a cover can never be carried over to a different track.
     */
    public static String trackKeyOf(MediaMetadata meta, String pkg) {
        String mediaId = "";
        try {
            String id = meta != null ? meta.getString(MediaMetadata.METADATA_KEY_MEDIA_ID) : null;
            if (id != null) mediaId = id;
        } catch (Throwable ignored) {}
        long duration = 0;
        try { duration = meta != null ? meta.getLong(MediaMetadata.METADATA_KEY_DURATION) : 0; } catch (Throwable ignored) {}
        return pkg + "::" + mediaId + "::" + metaText(meta, MediaMetadata.METADATA_KEY_TITLE)
                + "::" + metaText(meta, MediaMetadata.METADATA_KEY_ARTIST) + "::" + duration;
    }

    /**
     * Returns the cover for the CURRENT track, or "" when it isn't available yet. Apps usually publish the title first
     * and the cover bitmap a moment later: in that window this used to store the NEW track key and return the previous
     * track's cover (and, since the key then matched, never looked again). Now a missing cover is never papered over
     * with the previous track's — the caller gets "" (art_ready=false) and the settle ladder retries.
     */
    public static String getOrExtractArtwork(MediaMetadata meta, String pkg, String trackKey, boolean forceFullArt) {
        if (meta == null || pkg == null) return "";
        CachedArt cached = artCache.get(pkg);
        boolean sameTrack = (cached != null && trackKey.equals(cached.trackKey));

        if (!forceFullArt && sameTrack && cached.base64OrUri != null && !cached.base64OrUri.isEmpty()) {
            return cached.base64OrUri;
        }

        Bitmap art = extractBitmapFromMetadata(meta);
        if (art == null) {
            String uriStr = extractUriFromMetadata(meta);
            if (uriStr != null && !uriStr.isEmpty()) {
                if (isWeb(uriStr)) {
                    if (sameTrack && !cached.base64OrUri.isEmpty()) return cached.base64OrUri;
                    if (clients.isEmpty()) return uriStr;            // the one-shot tool: nobody is there to be told later
                    fetchCover(pkg, trackKey, uriStr);
                    return "";
                }
                art = decodeUriToBitmap(uriStr);
                if (art == null && uriStr.startsWith("data:")) {
                    artCache.put(pkg, new CachedArt(trackKey, uriStr));
                    return uriStr;
                }
            }
        }

        if (art != null) {
            String b64 = bitmapToBase64(art);
            if (!b64.isEmpty()) {
                artCache.put(pkg, new CachedArt(trackKey, b64));
                return b64;
            }
        }

        // No cover (yet) for this track: NEVER return the previous track's cover and do NOT record the new key, so the
        // next call (poller / settle ladder / media_get) tries again instead of trusting a stale entry.
        if (!sameTrack) {
            artCache.remove(pkg);
            return "";
        }
        return (cached != null && cached.base64OrUri != null) ? cached.base64OrUri : "";
    }
}
