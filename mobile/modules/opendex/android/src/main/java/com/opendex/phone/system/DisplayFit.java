package com.opendex.phone.system;

import android.app.Activity;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import androidx.annotation.Nullable;
import com.facebook.react.uimanager.DisplayMetricsHolder;
import com.opendex.phone.lib.R;

/**
 * Has React Native measure with the display that the app is on. It asks the phone's own display once for all, but OpenDeX shows
 * this app on displays of its own as well: with another density, which the user can change while the app is open, and the app
 * wanders between them without starting anew ({@code configChanges} in app.config.ts). UI thread.
 */
public final class DisplayFit {
    @Nullable private static Runnable changed;

    private DisplayFit() {}

    /** Called when lengths mean something else than before. */
    public static void onChange(@Nullable Runnable listener) {
        changed = listener;
    }

    /** From MainActivity, before React Native starts in it. */
    public static void begin(Activity activity) {
        fit(activity);
    }

    /** From MainActivity, once it has its window. */
    public static void follow(Activity activity) {
        View window = activity.getWindow().getDecorView();
        if (window.getTag(R.id.opendex_display_fit) != null) return;
        window.setTag(R.id.opendex_display_fit, true);
        // React Native looks at the phone's display again whenever it is turned.
        window.getViewTreeObserver().addOnGlobalLayoutListener(() -> changed(activity));
    }

    /** From MainActivity, after everybody else has heard of the change. */
    public static void changed(Activity activity) {
        if (!fit(activity)) return;
        View window = activity.getWindow().getDecorView();
        forgetSizes(window);
        window.requestLayout();
    }

    /** A view that is given the same number of pixels as before is not measured again, though they are another length now. */
    private static void forgetSizes(View view) {
        view.forceLayout();
        if (!(view instanceof ViewGroup group)) return;
        for (int i = 0; i < group.getChildCount(); i++) forgetSizes(group.getChildAt(i));
    }

    @SuppressWarnings("deprecation")   // scaledDensity: React Native reads it
    private static boolean fit(Activity activity) {
        DisplayMetrics here = activity.getResources().getDisplayMetrics();
        DisplayMetrics app = activity.getApplicationContext().getResources().getDisplayMetrics();
        DisplayMetrics known;
        try {
            known = DisplayMetricsHolder.getScreenDisplayMetrics();
        } catch (IllegalStateException first) {
            known = null;
        }
        if (known != null && isSame(known, here) && isSame(app, here)) return false;
        DisplayMetrics own = new DisplayMetrics();
        own.setTo(here);
        DisplayMetricsHolder.setScreenDisplayMetrics(own);
        if (app != here) {                     // the window's size in React Native is counted with these
            app.density = here.density;
            app.densityDpi = here.densityDpi;
            app.scaledDensity = here.scaledDensity;
        }
        if (changed != null) changed.run();
        return true;
    }

    @SuppressWarnings("deprecation")
    private static boolean isSame(DisplayMetrics one, DisplayMetrics other) {
        return one.density == other.density && one.scaledDensity == other.scaledDensity;
    }
}
