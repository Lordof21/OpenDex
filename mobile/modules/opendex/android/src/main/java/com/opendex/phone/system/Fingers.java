package com.opendex.phone.system;

import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewParent;
import com.facebook.react.uimanager.events.NativeGestureUtil;
import java.util.List;

/** What a native view has to say to the system and to React Native so that the fingers on it are its own. */
public final class Fingers {
    /** The strip along the left and right border in which the system's back gesture would start. */
    private static final int BACK_DP = 32;

    private Fingers() {}

    /**
     * Not a finger on the glass: OpenDeX shows this phone on a PC, and somebody clicks there. The system gives the
     * number of a real panel only to what a real panel felt.
     */
    public static boolean areFromAPc(MotionEvent event) {
        return event.getDeviceId() <= 0;
    }

    /** For every event of the view's touch stream, before it looks at it. */
    public static void claim(View view, MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN -> {
                view.requestUnbufferedDispatch(event);   // samples as the panel takes them, not once per frame
                ViewParent parent = view.getParent();
                if (parent != null) parent.requestDisallowInterceptTouchEvent(true);
                NativeGestureUtil.notifyNativeGestureStarted(view, event);   // keeps the stream out of JavaScript
            }
            case MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                NativeGestureUtil.notifyNativeGestureEnded(view, event);
            default -> { }
        }
    }

    /** After each change of its size. Without a width it gives them back. */
    public static void claimBorders(View view, int width, int height) {
        if (width == 0) {
            view.setSystemGestureExclusionRects(List.of());
            return;
        }
        int back = Math.round(BACK_DP * view.getResources().getDisplayMetrics().density);
        view.setSystemGestureExclusionRects(List.of(
            new Rect(0, 0, back, height), new Rect(width - back, 0, width, height)));
    }
}
