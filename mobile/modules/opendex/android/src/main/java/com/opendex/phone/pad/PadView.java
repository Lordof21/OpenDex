package com.opendex.phone.pad;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityManager;
import android.view.accessibility.AccessibilityManager.TouchExplorationStateChangeListener;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import com.opendex.phone.link.Wire;
import com.opendex.phone.system.Fingers;
import com.opendex.phone.system.ViewEvents;
import org.json.JSONArray;

/** The touch surface. It draws nothing: its background is React Native's. */
public final class PadView extends View {
    final PadInput input;

    private final PadInput.Out out;
    private final AccessibilityManager access;
    private final TouchExplorationStateChangeListener explored =
        on -> ViewEvents.emit(this, "topPadAccess", "on", on);

    PadView(Context context, PadInput.Out out) {
        super(context);
        this.out = new PadInput.Practice(out, this::isPractice);
        input = new PadInput(getResources().getDisplayMetrics(), new Haptics(context), this.out, new PadEvents(this));
        access = context.getSystemService(AccessibilityManager.class);
        setWillNotDraw(true);
    }

    @Override
    protected void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        input.cancel();
        input.measure(getResources().getDisplayMetrics());
    }

    private boolean isPractice() {
        return input.settings.practice;
    }

    @SuppressLint("ClickableViewAccessibility")   // clicks and scrolls are offered as accessibility actions below
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        Fingers.claim(this, event);
        input.onMotion(event);
        return true;
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        input.resized(width, height);
        claimBorders();
    }

    /** Only in front: beside another screen, or under the keyboard, it would take the back gesture away from that. */
    void claimBorders() {
        Fingers.claimBorders(this, input.settings.enabled && !input.settings.typing ? getWidth() : 0, getHeight());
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

    /**
     * Not when the window loses the focus: two fingers on the pad become two fingers in a DeX window, and Android gives the focus to the
     * display that was touched last. That ended every scroll 40 ms after it had begun. What really takes a touch away says so (ACTION_CANCEL).
     */
    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        super.onWindowVisibilityChanged(visibility);
        if (visibility != VISIBLE) input.cancel();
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
