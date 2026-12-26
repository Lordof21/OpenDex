package com.opendex.phone.files;

import android.Manifest;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.LocaleManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.LocaleList;
import androidx.annotation.Nullable;
import com.opendex.phone.lib.R;

/** The two notices about files: one that is on its way to the PC, and one that has come from there. And how every notice begins. */
public final class Notices {
    static final int TRANSFER = 1;
    private static final int ARRIVED = 2;

    private Notices() {}

    static Notification transfer(Context context, @Nullable Item item, PendingIntent cancel) {
        boolean isKnown = item != null && item.size() > 0;
        Notification.Builder notice = builder(context, "transfer", R.string.opendex_transfer,
            NotificationManager.IMPORTANCE_LOW)
            .setContentTitle(item == null ? context.getString(R.string.opendex_transfer) : item.name())
            .setProgress(100, isKnown ? (int) (item.sent() * 100 / item.size()) : 0, !isKnown)
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(
                null, context.getString(R.string.opendex_cancel), cancel).build());
        return notice.build();
    }

    /**
     * False when the user has not allowed notices yet. {@code uri} belongs to Android's media collection. This app has
     * no right of its own to read it, so only what a gallery or a player can open is opened directly.
     */
    static boolean arrived(Context context, String name, Uri uri, String mime) {
        if (!isAllowed(context)) return false;
        boolean isMedia = mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/");
        Intent open = isMedia
            ? new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
            : new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        Notification notice = builder(context, "arrived", R.string.opendex_files,
            NotificationManager.IMPORTANCE_DEFAULT)
            .setContentTitle(context.getString(R.string.opendex_arrived))
            .setContentText(name)
            .setContentIntent(PendingIntent.getActivity(context, uri.hashCode(), open, flags))
            .setAutoCancel(true)
            .build();
        context.getSystemService(NotificationManager.class).notify(uri.toString(), ARRIVED, notice);
        return true;
    }

    /**
     * The same context, speaking the language that was chosen for this app. The one of a process that Android has started
     * for a call from outside may still have the phone's.
     */
    public static Context spoken(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return context;
        LocaleList chosen = context.getSystemService(LocaleManager.class).getApplicationLocales();
        if (chosen.isEmpty()) return context;
        Configuration words = new Configuration();
        words.setLocales(chosen);
        return context.createConfigurationContext(words);
    }

    public static boolean isAllowed(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    public static Notification.Builder builder(Context context, String channel, int name, int importance) {
        context.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(channel, context.getString(name), importance));
        return new Notification.Builder(context, channel).setSmallIcon(R.drawable.opendex_tile);
    }
}
