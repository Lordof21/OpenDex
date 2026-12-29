package com.opendex.phone;

import android.app.Activity;
import android.app.LocaleManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.LocaleList;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Window;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.opendex.phone.files.FileSender;
import com.opendex.phone.files.TransferService;
import com.opendex.phone.keys.VolumeKeys;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Requests;
import com.opendex.phone.link.TunnelService;
import com.opendex.phone.link.Wire;
import com.opendex.phone.pad.Haptics;
import com.opendex.phone.pad.PadInput;
import com.opendex.phone.screen.VideoDecoder;
import com.opendex.phone.spec.NativeOpenDexSpec;
import com.opendex.phone.system.DisplayFit;
import com.opendex.phone.system.HomeShortcut;
import com.opendex.phone.system.LiveNotice;
import com.opendex.phone.system.PadTileService;
import com.opendex.phone.system.WindowModes;
import com.opendex.phone.system.WindowTap;
import java.io.IOException;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The door between JavaScript and the native side: each method makes one call. The connection lives longer than this
 * object, which dies whenever JavaScript is loaded anew.
 */
final class OpenDexModule extends NativeOpenDexSpec implements LifecycleEventListener, LinkCore.Listener {
    private static final String TAG = "OpenDeX";

    /** What a screen may send. Clicks, gestures and the volume under a finger come from the native side alone. */
    private static final Set<String> SENDS = Set.of(
        "surface", "key", "win.list", "view.resize", "view.set", "view.close", "strip", "devret.list", "prefs");

    /** What a screen may ask. The rest of the requests belong to the native side. */
    private static final Set<String> ASKS = Set.of(
        "seek", "media", "arrows", "win.close", "view.open", "devret.move", "go", "power", "opendex.start", "opendex.repair", "file.show",
        "update.ask");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final WindowModes modes;
    private final LinkCore link;
    private final FileSender files;
    private final FileSender.Watcher watcher = (items, busy) -> emitOnFiles(FileSender.json(items));
    private final Haptics haptics;
    private final VolumeKeys volume;
    @Nullable private WindowTap tap;

    OpenDexModule(ReactApplicationContext context) {
        super(context);
        link = LinkCore.get(context);
        files = FileSender.get(context);
        haptics = new Haptics(context);
        modes = new WindowModes(
            context, locked -> onMessage(Wire.message("phone", "locked", locked).toString()));
        volume = new VolumeKeys(context, link, this::emitOnVolume);
    }

    @Override
    public void initialize() {
        super.initialize();
        getReactApplicationContext().addLifecycleEventListener(this);
        link.addListener(this);
        files.watch(watcher);
        ui.post(() -> DisplayFit.onChange(this::tellDimensions));
    }

    @Override
    public void invalidate() {
        ui.post(() -> DisplayFit.onChange(null));
        link.removeListener(this);
        files.unwatch(watcher);
        ui.post(() -> {
            modes.pause();
            listen(null);
        });
        getReactApplicationContext().removeLifecycleEventListener(this);
        super.invalidate();
    }

    // --- from JavaScript ---

    /**
     * {@code {link, state, motion, pictures, locked, screen, app}}. Blocks JavaScript, so it only copies what is in
     * memory.
     */
    @NonNull
    @Override
    public String snapshot() {
        DisplayMetrics metrics = getReactApplicationContext().getResources().getDisplayMetrics();
        try {
            return link.snapshot()
                .put("locked", modes.isLocked())
                .put("screen", new JSONObject()
                    .put("xdpi", PadInput.dpi(metrics.xdpi, metrics.densityDpi))
                    .put("ydpi", PadInput.dpi(metrics.ydpi, metrics.densityDpi)))
                .put("app", new JSONObject()
                    .put("version", link.version()).put("sdk", Build.VERSION.SDK_INT).put("brand", Build.BRAND)
                    .put("model", Build.MODEL).put("off_home", HomeShortcut.isMissing(getReactApplicationContext()))
                    .put("waits", TunnelService.isWaitChosen(getReactApplicationContext())))
                .toString();
        } catch (JSONException impossible) {   // constant names, finite numbers
            throw new IllegalStateException(impossible);
        }
    }

    @Override
    public void send(String type, String json) {
        if (!SENDS.contains(type)) {
            Log.w(TAG, "a screen may not send this message");
            return;
        }
        try {
            link.send(new JSONObject(json).put("t", type));
        } catch (JSONException broken) {
            Log.w(TAG, "a screen sent text that is no JSON");
        }
    }

    /** Resolves with the {@code result}'s JSON; a "no" of the PC and no answer reject with their name. */
    @Override
    public void request(String type, String json, Promise promise) {
        if (!ASKS.contains(type)) {
            promise.reject("bad_message", "a screen may not ask this");
            return;
        }
        Requests.Answer answer = result -> {
            if (result.optBoolean("ok")) promise.resolve(result.toString());
            else promise.reject(result.optString("code", "timeout"), type);
        };
        try {
            JSONObject message = new JSONObject(json).put("t", type);
            if (type.equals("view.open")) message.put("codecs", new JSONArray(VideoDecoder.codecs()));
            if (type.equals("update.ask")) link.askUpdate(answer);
            else link.request(message, answer);
        } catch (JSONException broken) {
            promise.reject("bad_message", "a screen asked in text that is no JSON");
        }
    }

    @Override
    public void usePc(String id) {
        link.usePc(id);
    }

    @Override
    public void disconnect(String what) {
        ReactApplicationContext context = getReactApplicationContext();
        if (!what.equals("apps")) link.disconnect();
        if (what.equals("control")) return;    // the phone's windows on the PC have a line of their own
        LiveNotice.disconnect(context);
        TunnelService.endSoon();
        if (!what.equals("quit")) return;
        TunnelService.setClosed(context, true);
        ui.post(() -> {
            Activity activity = context.getCurrentActivity();
            if (activity != null) activity.finishAndRemoveTask();
        });
    }

    @Override
    public void wake(Promise promise) {
        link.wake(code -> {
            if (code == null) promise.resolve(null);
            else promise.reject(code, "wake");
        });
    }

    /** Runs on React Native's own thread for modules, which may wait for the disk. */
    @Override
    public void forgetPc(String id, Promise promise) {
        try {
            if (!id.isEmpty()) link.forget(id);
            promise.resolve(null);
        } catch (IOException notStored) {
            promise.reject("write_failed", "forgetPc");
        }
    }

    /** Resolves once the PC has agreed; until then {@code onMessage} brings the {@code digits} to compare. */
    @Override
    public void pairFromLink(String url, Promise promise) {
        link.pairFromLink(url, digits -> onMessage(Wire.message("digits", "code", digits).toString()), code -> {
            if (code == null) promise.resolve(null);
            else promise.reject(code, "pairFromLink");
        });
    }

    @Override
    public void leavePairing() {
        link.leavePairing();
    }

    /** The app itself changes nothing in the phone's settings; it only opens the page where the user can. */
    @Override
    public void openSettings(String page) {
        String action = page.equals("network") ? Settings.ACTION_WIFI_SETTINGS : Settings.ACTION_SETTINGS;
        try {
            getReactApplicationContext().startActivity(new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException without) {
            Log.w(TAG, "this phone has no such settings page");
        }
    }

    /** Whether the PC may call this app while it is in the background. */
    @Override
    public void setWaits(boolean on) {
        TunnelService.setMayWait(getReactApplicationContext(), on);
    }

    @Override
    public void setLanguage(String tag) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        getReactApplicationContext().getSystemService(LocaleManager.class)
            .setApplicationLocales(LocaleList.forLanguageTags(tag));   // an empty text is an empty list
    }

    @Override
    public void setMode(String json) {
        ui.post(() -> {
            try {
                modes.apply(json);
            } catch (JSONException broken) {
                Log.w(TAG, "a screen asked for a mode that is no JSON");
            }
        });
    }

    @Override
    public void addTile() {
        ui.post(() -> PadTileService.offer(getReactApplicationContext()));
    }

    @Override
    public void addShortcut() {
        ui.post(() -> HomeShortcut.offer(getReactApplicationContext()));
    }

    /** {@code retry} or {@code cancel}; {@code list} only asks for {@code onFiles}. */
    @Override
    public void outbox(String action, String id) {
        if (action.equals("list")) files.watch(watcher);
        else files.act(action, id);
    }

    @Override
    public void haptic(String kind) {
        haptics.play(kind);
    }

    @Override
    public void copy(String text) {
        ClipboardManager clipboard = getReactApplicationContext().getSystemService(ClipboardManager.class);
        clipboard.setPrimaryClip(ClipData.newPlainText("OpenDeX", text));
    }

    /** {@code {src, level}} of what the volume keys turn, or nothing. */
    @Override
    public void setVolumeTarget(String json) {
        ui.post(() -> {
            try {
                volume.setTarget(json);
            } catch (JSONException broken) {
                Log.w(TAG, "a screen named a source that is no JSON");
            }
        });
    }

    // --- from the connection, on its thread ---

    @Override
    public void onLink(String json) {
        emitOnLink(json);
    }

    @Override
    public void onMessage(String json) {
        emitOnMessage(json);
    }

    @Override
    public void onFeel(String kind) {
        haptics.feel(kind);
    }

    // --- from the display ---

    /** React Native says this itself only when the phone is turned or its text size changes. */
    @SuppressWarnings("deprecation")
    private void tellDimensions() {
        ReactApplicationContext context = getReactApplicationContext();
        Activity activity = context.getCurrentActivity();
        if (activity == null || !context.hasActiveReactInstance()) return;
        DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
        WritableMap both = Arguments.createMap();
        for (String which : List.of("windowPhysicalPixels", "screenPhysicalPixels")) {
            WritableMap one = Arguments.createMap();
            one.putInt("width", metrics.widthPixels);
            one.putInt("height", metrics.heightPixels);
            one.putDouble("scale", metrics.density);
            one.putDouble("fontScale", activity.getResources().getConfiguration().fontScale);
            one.putDouble("densityDpi", metrics.densityDpi);
            both.putMap(which, one);
        }
        context.emitDeviceEvent("didUpdateDimensions", both);
    }

    // --- from the activity ---

    @Override
    public void onHostResume() {
        Activity activity = getReactApplicationContext().getCurrentActivity();
        if (activity != null) {
            listen(activity.getWindow());
            modes.resume(activity);
        }
        TunnelService.setClosed(getReactApplicationContext(), false);
        link.setForeground(true);
        files.resume();
    }

    @Override
    public void onHostPause() {
        // A moment later Android would not allow it any more.
        if (files.isSending()) TransferService.start(getReactApplicationContext(), List.of());
        modes.pause();
        link.setForeground(false);
    }

    @Override
    public void onHostDestroy() {}

    /** Keys and touches of the window that is in front; a new activity brings a new one. */
    private void listen(@Nullable Window window) {
        if (tap != null) {
            if (tap.isOn(window)) return;
            tap.remove();
        }
        tap = window == null ? null : new WindowTap(window, volume::onKey, modes::touched);
    }
}
