package com.opendex.phone.system;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import com.opendex.phone.files.Notices;
import com.opendex.phone.lib.R;

/**
 * The notice that OpenDeX on the PC is connected to this phone, with the way to end that. Android 16 and later show it
 * beside the clock too. The PC says every 40 seconds that the session still runs; when it falls silent, the notice goes.
 */
public final class LiveNotice extends BroadcastReceiver {
    /** The daemon reports this one to the PC, which then ends the session (DISCONNECT_TAG in companion.py). */
    private static final String DISCONNECT = "opendex.disconnect";
    private static final String LIVE = "opendex.live";
    private static final String SWIPED = "opendex.swiped";
    private static final String TOLD = "opendex.told";
    private static final int ID = 3;
    private static final long SILENCE_MS = 100_000;
    private static final long ENDING_MS = 10_000;
    /** Notification.EXTRA_REQUEST_PROMOTED_ONGOING, which older compile targets do not name. */
    private static final String PROMOTED = "android.requestPromotedOngoing";

    /** {@code session}: when it began, in seconds; 0 when it has ended. Any thread. */
    public static void tell(Context context, long session, String pc) {
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        SharedPreferences stored = stored(context);
        if (session == 0) {
            stored.edit().remove(TOLD).apply();
            notices.cancel(LIVE, ID);
            notices.cancel(DISCONNECT, ID);
            return;
        }
        stored.edit().putLong(TOLD, System.currentTimeMillis()).apply();
        if (!Notices.isAllowed(context) || stored.getLong(SWIPED, 0) == session) return;
        stored.edit().putLong(LIVE, System.currentTimeMillis()).apply();
        notices.notify(LIVE, ID, live(context, session, pc));
    }

    /** The same as the notice's own button, for the one in the app. Nothing when OpenDeX is not connected. */
    public static void disconnect(Context context) {
        if (System.currentTimeMillis() - stored(context).getLong(TOLD, 0) < SILENCE_MS) sayDisconnect(context);
    }

    private static void sayDisconnect(Context context) {
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        Context spoken = Notices.spoken(context);
        notices.cancel(LIVE, ID);
        notices.notify(DISCONNECT, ID, builder(spoken)
            .setContentTitle(spoken.getString(R.string.opendex_disconnecting))
            .setTimeoutAfter(ENDING_MS)
            .build());
    }

    private static Notification live(Context context, long session, String pc) {
        Bundle extras = new Bundle();
        extras.putBoolean(PROMOTED, true);
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        Notification.Builder notice = builder(context)
            .setContentTitle(context.getString(R.string.opendex_session_on))
            .setContentText(pc)
            .setWhen(Math.min(session * 1000, System.currentTimeMillis()))
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setTimeoutAfter(SILENCE_MS)
            .setDeleteIntent(own(context, SWIPED, session))
            .addExtras(extras)
            .addAction(new Notification.Action.Builder(
                null, context.getString(R.string.opendex_disconnect), own(context, DISCONNECT, session)).build());
        if (open != null) {
            notice.setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE));
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) notice.setShortCriticalText("OpenDeX");
        return notice.build();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        SharedPreferences stored = stored(context);
        if (SWIPED.equals(intent.getAction())) {
            // Android calls this also when the notice has run out. Then the PC may come back with it.
            boolean isSwiped = System.currentTimeMillis() - stored.getLong(LIVE, 0) < SILENCE_MS - 5_000;
            if (isSwiped) stored.edit().putLong(SWIPED, intent.getLongExtra("session", 0)).apply();
        } else if (DISCONNECT.equals(intent.getAction())) {
            sayDisconnect(context);
        }
    }

    private static Notification.Builder builder(Context context) {
        return Notices.builder(context, "session", R.string.opendex_session, NotificationManager.IMPORTANCE_LOW);
    }

    private static PendingIntent own(Context context, String action, long session) {
        Intent intent = new Intent(context, LiveNotice.class).setAction(action).putExtra("session", session);
        return PendingIntent.getBroadcast(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static SharedPreferences stored(Context context) {
        return context.getSharedPreferences(LIVE, Context.MODE_PRIVATE);
    }
}
