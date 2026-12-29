package com.opendex.phone.link;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.files.Notices;
import com.opendex.phone.lib.R;
import com.opendex.phone.system.LiveNotice;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

/**
 * Keeps the process alive while the app is not on the screen. It does one of two things: it waits until the PC calls
 * ({@link LinkCore}), which costs no traffic and holds no lock; or it runs the {@link Tunnel}, through which the phone's
 * windows on the PC go. The PC starts that one with its adb shell, or through {@link LinkCore}. It ends when the PC stays away.
 */
public final class TunnelService extends Service {
    private static final String TAG = "OpenDeXTunnel";
    private static final int NOTICE = 4;
    private static final long GOODBYE_MS = 6_000;
    private static final String WAITS = "waits";
    private static final String CLOSED = "closed";

    /** Android lets nobody start a service from the background, but this one may be there already. UI thread. */
    @Nullable private static TunnelService running;

    private static final Handler ui = new Handler(Looper.getMainLooper());
    @Nullable private Tunnel tunnel;
    private PowerManager.WakeLock awake;
    private WifiManager.WifiLock air;

    /** The PC has asked for a tunnel. Any thread. */
    static void start(Context context, JSONObject asked) {
        Intent intent = new Intent(context, TunnelService.class).putExtra("port", asked.optInt("port"))
            .putExtra("addrs", String.join(",", Wire.texts(asked.optJSONArray("addrs"), List.of())));
        ui.post(() -> {
            if (running != null) running.take(intent);
            else launch(context, intent);
        });
    }

    /** Any thread. Only from the screen, or where Android allows it: after a start of the phone, after an update. */
    static void waitForPc(Context context) {
        ui.post(() -> {
            if (running == null) launch(context, new Intent(context, TunnelService.class));
            else running.settle();
        });
    }

    /** The user has forgotten these PCs: nothing of theirs may go on, whether they can be told or not. Any thread. */
    static void endFor(Context context, Set<String> endpoints) {
        ui.post(() -> {
            if (running == null || running.tunnel == null || !running.tunnel.leadsToOne(endpoints)) return;
            Tunnel ended = running.tunnel;
            ended.end();
            running.over(ended, true);
        });
    }

    /** The user has disconnected. The PC hears of it through this very line and ends it; one that does not is not waited for. Any thread. */
    public static void endSoon() {
        ui.post(() -> {
            Tunnel ending = running == null ? null : running.tunnel;
            if (ending == null) return;
            ui.postDelayed(() -> {
                if (running == null || running.tunnel != ending) return;
                ending.end();
                running.over(ending, true);
            }, GOODBYE_MS);
        });
    }

    /** The PC calls because no line for adb waits there. One that seems to stand here is dead, and is dialled anew at once. Any thread. */
    static void missed() {
        ui.post(() -> {
            if (running != null && running.tunnel != null) running.tunnel.missed();
        });
    }

    /** No PC is paired any more, and {@link #endFor} has ended what was open. */
    static void stopWaiting(Context context) {
        ui.post(() -> {
            if (running != null && running.tunnel == null) running.stopSelf();
        });
    }

    /** The user's choice; at first yes. */
    public static boolean isWaitChosen(Context context) {
        return stored(context).getBoolean(WAITS, true);
    }

    /** Not after "Quit" either, until the user opens the app: also not when the phone starts anew. */
    static boolean mayWait(Context context) {
        return isWaitChosen(context) && !stored(context).getBoolean(CLOSED, false);
    }

    /** The user has quit the app, or opens it again. A line that is still saying goodbye may finish. Any thread. */
    public static void setClosed(Context context, boolean on) {
        if (stored(context).getBoolean(CLOSED, false) == on) return;
        stored(context).edit().putBoolean(CLOSED, on).apply();
        reconsider(context);
    }

    public static void setMayWait(Context context, boolean on) {
        stored(context).edit().putBoolean(WAITS, on).apply();
        reconsider(context);
    }

    private static void reconsider(Context context) {
        if (mayWait(context)) LinkCore.get(context).keepWaiting();
        else ui.post(() -> {
            if (running != null) running.settle();
        });
    }

    private static SharedPreferences stored(Context context) {
        return context.getSharedPreferences("opendex.wait", Context.MODE_PRIVATE);
    }

    private static void launch(Context context, Intent intent) {
        try {
            context.startForegroundService(intent);
        } catch (IllegalStateException | SecurityException refused) {
            Log.w(TAG, "no service: " + refused.getClass().getSimpleName());
        }
    }

    @Override
    @SuppressWarnings("deprecation")   // the newer mode works only while the app is on the screen
    public void onCreate() {
        running = this;
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "opendex:tunnel");
        air = getSystemService(WifiManager.class).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "opendex:tunnel");
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int id) {
        show();                                // within seconds of the start, whatever follows
        if (intent != null) take(intent);
        settle();
        return START_STICKY;                   // it outlives the app's place among the recent ones; only "disconnect" ends the session
    }

    private void take(Intent intent) {
        int port = intent.getIntExtra("port", 0);
        if (port < 1 || port > 65_535) return;
        String places = intent.getStringExtra("addrs");
        List<String> addrs = places == null || places.isEmpty() ? List.of()
            : Arrays.stream(places.split(",")).filter(one -> Nearby.ipv4(one) != null).limit(8).toList();
        if (tunnel == null || !tunnel.leadsTo(port, addrs)) {
            if (tunnel != null) tunnel.end();
            Tunnel[] own = new Tunnel[1];
            own[0] = new Tunnel(LinkCore.get(this), port, addrs, isOff -> ui.post(() -> over(own[0], isOff)));
            tunnel = own[0];
            tunnel.start();
        }
        if (!awake.isHeld()) awake.acquire();
        if (!air.isHeld()) air.acquire();
        settle();
    }

    /** {@code isOff}: OpenDeX was closed without a farewell, or its PC was forgotten. Otherwise it may have gone on over a cable, and still says so. */
    private void over(Tunnel which, boolean isOff) {
        if (tunnel != which || running != this) return;
        tunnel = null;
        release();
        if (isOff) LiveNotice.tell(this, 0, "");
        settle();
    }

    /** Waits, carries, or has nothing left to do. */
    private void settle() {
        boolean waits = mayWait(this);
        LinkCore.get(this).setWaiting(waits);
        if (tunnel == null && !waits) stopSelf();
        else show();
    }

    private void show() {
        int text = tunnel == null ? R.string.opendex_line_waits : R.string.opendex_line_on;
        Notification notice = Notices.builder(this, "line", R.string.opendex_line, NotificationManager.IMPORTANCE_MIN)
            .setContentTitle(getString(text)).setOngoing(true).build();
        try {
            startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        } catch (IllegalStateException | SecurityException refused) {   // begun anew by Android, at a time when it does not allow it
            Log.w(TAG, "not in front: " + refused.getClass().getSimpleName());
            stopSelf();
        }
    }

    private void release() {
        if (awake.isHeld()) awake.release();
        if (air.isHeld()) air.release();
    }

    @Override
    public void onDestroy() {
        running = null;
        LinkCore.get(this).setWaiting(false);
        if (tunnel != null) tunnel.end();
        tunnel = null;
        release();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
