package com.opendex.phone.pad;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewParent;
import android.view.accessibility.AccessibilityManager;
import android.view.accessibility.AccessibilityManager.TouchExplorationStateChangeListener;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.events.NativeGestureUtil;
import com.opendex.phone.link.Wire;
import com.opendex.phone.system.ViewEvents;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;

/** The touch surface. It draws nothing: its background is React Native's. */
public final class PadView extends View implements PadInput.Screen {
    /** The strip along the left and right border in which the system's back gesture would start. */
    private static final int BACK_DP = 32;

    final PadInput input;

    private final PadInput.Out out;
    private final AccessibilityManager access;
    private final TouchExplorationStateChangeListener explored =
        on -> ViewEvents.emit(this, "topPadAccess", "on", on);
    private final int back;

    PadView(Context context, PadInput.Out out) {
        super(context);
        this.out = out;
        input = new PadInput(getResources().getDisplayMetrics(), new Haptics(context), out, this);
        access = context.getSystemService(AccessibilityManager.class);
        back = Math.round(BACK_DP * getResources().getDisplayMetrics().density);
        setWillNotDraw(true);
    }

    @SuppressLint("ClickableViewAccessibility")   // clicks and scrolls are offered as accessibility actions below
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN -> {
                requestUnbufferedDispatch(event);   // samples as the panel takes them, not once per frame
                ViewParent parent = getParent();
                if (parent != null) parent.requestDisallowInterceptTouchEvent(true);
                NativeGestureUtil.notifyNativeGestureStarted(this, event);   // keeps the stream out of JavaScript
            }
            case MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                NativeGestureUtil.notifyNativeGestureEnded(this, event);
            default -> { }
        }
        input.onMotion(event);
        return true;
    }

    @Override
    public void padButton(String id) {
        ViewEvents.emit(this, "topPadButton", "id", id);
    }

    @Override
    public void padGesture(String name) {
        ViewEvents.emit(this, "topPadGesture", "name", name);
    }

    @Override
    public void padNotice(String code) {
        ViewEvents.emit(this, "topPadNotice", "code", code);
    }

    @Override
    public void padAdjust(String phase, QuickAdjustMath now) {
        WritableMap data = Arguments.createMap();
        data.putString("phase", phase);
        data.putString("kind", now.kind().name().toLowerCase(Locale.ROOT));
        data.putDouble("value", now.value);
        data.putDouble("delta", now.delta);
        data.putInt("tier", now.stage);
        data.putInt("edge", now.edge);
        data.putInt("placement", now.placement);
        data.putDouble("out", now.out);
        data.putInt("source", now.source);
        ViewEvents.emit(this, "topAdjust", data);
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        input.resized(width, height);
        setSystemGestureExclusionRects(List.of(
            new Rect(0, 0, back, height), new Rect(width - back, 0, width, height)));
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        access.addTouchExplorationStateChangeListener(explored);
        if (access.isTouchExplorationEnabled()) explored.onTouchExplorationStateChanged(true);
    }

    @Override
    protected void onDetachedFromWindow() {
        access.removeTouchExplorationStateChangeListener(explored);
        input.cancel();
        super.onDetachedFromWindow();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) input.cancel();
    }

    // --- with a screen reader the fingers belong to it: click and scroll as actions ---

    @Override
    public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        if (!input.settings.enabled) return;
        info.addAction(AccessibilityAction.ACTION_CLICK);
        info.addAction(AccessibilityAction.ACTION_SCROLL_UP);
        info.addAction(AccessibilityAction.ACTION_SCROLL_DOWN);
        info.addAction(AccessibilityAction.ACTION_SCROLL_LEFT);
        info.addAction(AccessibilityAction.ACTION_SCROLL_RIGHT);
    }

    @Override
    public boolean performAccessibilityAction(int action, Bundle arguments) {
        if (!input.settings.enabled) return super.performAccessibilityAction(action, arguments);
        if (action == AccessibilityAction.ACTION_CLICK.getId()) {
            input.press("left", true);
            input.press("left", false);
            input.end();
        } else if (action == AccessibilityAction.ACTION_SCROLL_UP.getId()) {
            press("pageup");
        } else if (action == AccessibilityAction.ACTION_SCROLL_DOWN.getId()) {
            press("pagedown");
        } else if (action == AccessibilityAction.ACTION_SCROLL_LEFT.getId()) {
            press("left");
        } else if (action == AccessibilityAction.ACTION_SCROLL_RIGHT.getId()) {
            press("right");
        } else {
            return super.performAccessibilityAction(action, arguments);
        }
        return true;
    }

    private void press(String key) {
        out.send(Wire.message("key", "key", key, "mods", new JSONArray()));
    }
}
