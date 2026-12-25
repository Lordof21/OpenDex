package com.opendex.phone.files;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.files.Item.State;
import java.util.List;

/**
 * Keeps the app alive while a file is on its way and nobody looks at it. It does nothing itself; its notice shows how
 * far it is and can end it. As long as it lives, the right to read what was shared lives too.
 */
public final class TransferService extends Service implements FileSender.Watcher {
    private static final String TAG = "OpenDeXFiles";
    private static final String CANCEL = "cancel";
    private static final long NOTICE_MS = 500;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FileSender sender;
    private int started;
    private long shown;

    /** Only from an app that is in front or was a moment ago. Without it the sending goes on while the app is open. */
    public static void start(Context context, List<Uri> sources) {
        Intent intent = new Intent(context, TransferService.class);
        if (!sources.isEmpty()) {
            ClipData clip = ClipData.newRawUri("", sources.get(0));
            for (Uri source : sources.subList(1, sources.size())) clip.addItem(new ClipData.Item(source));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).setClipData(clip);
        }
        try {
            context.startForegroundService(intent);
        } catch (IllegalStateException | SecurityException refused) {
            Log.w(TAG, "no service for the transfer: " + refused.getClass().getSimpleName());
        }
    }

    @Override
    public void onCreate() {
        sender = FileSender.get(this);
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int id) {
        started = id;
        show(null);
        if (intent != null && CANCEL.equals(intent.getAction())) sender.cancelCurrent();
        sender.watch(this);                      // answers at once, so a service without work ends again
        return START_NOT_STICKY;
    }

    @Override
    public void onFiles(List<Item> items, boolean busy) {
        if (busy && SystemClock.uptimeMillis() - shown < NOTICE_MS) return;
        Item current = null;
        for (Item item : items) if (item.state() == State.SENDING) current = item;
        Item sent = current;
        ui.post(() -> {
            if (busy) show(sent);
            else stopSelf(started);
        });
    }

    private void show(@Nullable Item item) {
        shown = SystemClock.uptimeMillis();
        PendingIntent cancel = PendingIntent.getForegroundService(
            this, 0, new Intent(this, TransferService.class).setAction(CANCEL), PendingIntent.FLAG_IMMUTABLE);
        if (item == null) {
            startForeground(Notices.TRANSFER, Notices.transfer(this, null, cancel),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            getSystemService(NotificationManager.class)
                .notify(Notices.TRANSFER, Notices.transfer(this, item, cancel));
        }
    }

    /** From Android 15 on: six hours a day are all that a transfer gets. The rest goes when the app is open. */
    @Override
    public void onTimeout(int id, int type) {
        sender.pause();
        stopSelf();
    }

    @Override
    public void onDestroy() {
        sender.unwatch(this);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
