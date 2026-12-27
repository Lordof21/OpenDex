package com.opendex.phone;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.BaseReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.module.model.ReactModuleInfo;
import com.facebook.react.module.model.ReactModuleInfoProvider;
import com.facebook.react.uimanager.ViewManager;
import com.opendex.phone.keys.KeyInputViewManager;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.pad.PadViewManager;
import com.opendex.phone.screen.ScreenViewManager;
import com.opendex.phone.system.EdgeViewManager;
import java.util.List;
import java.util.Map;

/** What React Native finds when it links this library. */
public final class OpenDexPackage extends BaseReactPackage {
    @Nullable
    @Override
    public NativeModule getModule(@NonNull String name, @NonNull ReactApplicationContext context) {
        return name.equals(OpenDexModule.NAME) ? new OpenDexModule(context) : null;
    }

    @NonNull
    @Override
    public ReactModuleInfoProvider getReactModuleInfoProvider() {
        return () -> Map.of(OpenDexModule.NAME, new ReactModuleInfo(
            OpenDexModule.NAME, OpenDexModule.class.getName(), false, false, false, true));
    }

    @SuppressWarnings("rawtypes")   // as the interface declares it
    @NonNull
    @Override
    public List<ViewManager> createViewManagers(@NonNull ReactApplicationContext context) {
        keepFingers(context);
        LinkCore link = LinkCore.get(context);
        return List.of(new PadViewManager(link), new KeyInputViewManager(link), new ScreenViewManager(link),
            new EdgeViewManager());
    }

    /** Expo's menu in a development build opens when three fingers rest, which they do on the pad. Shaking the phone still opens
     * it, and whoever switches the gesture on in that menu keeps it (DevMenuPreferences.kt). */
    private static void keepFingers(Context context) {
        if ((context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) return;
        SharedPreferences menu = context.getSharedPreferences("expo.modules.devmenu.sharedpreferences", Context.MODE_PRIVATE);
        if (!menu.contains("touchGestureEnabled")) menu.edit().putBoolean("touchGestureEnabled", false).apply();
    }
}
