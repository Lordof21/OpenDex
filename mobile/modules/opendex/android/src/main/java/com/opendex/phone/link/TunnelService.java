package com.opendex.phone.link;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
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
import java.util.Arrays;
import java.util.List;
import org.json.JSONObject;

/**
 * Keeps the {@link Tunnel} alive while the app is not on the screen: the phone's windows on the PC run through it. The PC
 * starts it with its adb shell, or through {@link LinkCore} while the app is in front. It ends when the PC stays away.
 */
public final class TunnelService extends Service {
    private static final String TAG = "OpenDeXTunnel";
    private static final int NOTICE = 4;

    private final Handler ui = new Handler(Looper.getMainLooper());
    @Nullable private Tunnel tunnel;
    private PowerManager.WakeLock awake;
    private WifiManager.WifiLock air;

    static void start(Context context, JSONObject asked) {
        Intent intent = new Intent(context, TunnelService.class).putExtra("port", asked.optInt("port"))
            .putExtra("addrs", String.join(",", Wire.texts(asked.optJSONArray("addrs"), List.of())));
        try {
            context.startForegroundService(intent);
        } catch (IllegalStateException | SecurityException refused) {
            Log.w(TAG, "no service: " + refused.getClass().getSimpleName());
        }
    }

    @Override
    @SuppressWarnings("deprecation")   // the newer mode works only while the app is on the screen
    public void onCreate() {
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "opendex:tunnel");
        air = getSystemService(WifiManager.class).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "opendex:tunnel");
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int id) {
        Notification notice = Notices.builder(this, "line", R.string.opendex_line, NotificationManager.IMPORTANCE_MIN)
            .setContentTitle(getString(R.string.opendex_line_on)).setOngoing(true).build();
        startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        int port = intent == null ? 0 : intent.getIntExtra("port", 0);
        if (port < 1 || port > 65_535) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String places = intent.getStringExtra("addrs");
        List<String> addrs = places == null || places.isEmpty() ? List.of()
            : Arrays.stream(places.split(",")).filter(one -> Nearby.ipv4(one) != null).limit(8).toList();
        if (tunnel == null || !tunnel.leadsTo(port, addrs)) {
            if (tunnel != null) tunnel.end();
            tunnel = new Tunnel(LinkCore.get(this), port, addrs, () -> ui.post(this::stopSelf));
            tunnel.start();
        }
        if (!awake.isHeld()) awake.acquire();
        if (!air.isHeld()) air.acquire();
        return START_REDELIVER_INTENT;         // Android may end the process; then it starts this again as it was
    }

    @Override
    public void onDestroy() {
        if (tunnel != null) tunnel.end();
        if (awake.isHeld()) awake.release();
        if (air.isHeld()) air.release();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
