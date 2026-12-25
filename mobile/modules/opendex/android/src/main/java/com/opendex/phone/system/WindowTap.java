package com.opendex.phone.system;

import android.view.ActionMode;
import android.view.KeyEvent;
import android.view.KeyboardShortcutGroup;
import android.view.Menu;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.SearchEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager.LayoutParams;
import android.view.accessibility.AccessibilityEvent;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.util.List;
import java.util.function.Predicate;

/**
 * Hears of a window's keys and touches before its activity does. A key that {@code keys} takes ends here; everything
 * else goes on as before. It is written out and no {@code Proxy}, because every movement of a finger passes through.
 */
public final class WindowTap implements Window.Callback {
    private final Window window;
    private final Window.Callback next;
    private final Predicate<KeyEvent> keys;
    private final Runnable touched;
    private boolean removed;

    public WindowTap(Window window, Predicate<KeyEvent> keys, Runnable touched) {
        this.window = window;
        this.keys = keys;
        this.touched = touched;
        next = window.getCallback();
        window.setCallback(this);
    }

    public boolean isOn(@Nullable Window other) {
        return window == other;
    }

    /** Someone may have wrapped it once more. Then it stays and passes everything on. */
    public void remove() {
        removed = true;
        if (window.getCallback() == this) window.setCallback(next);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        return !removed && keys.test(event) || next.dispatchKeyEvent(event);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (!removed) touched.run();
        return next.dispatchTouchEvent(event);
    }

    // --- passed on ---

    @Override
    public boolean dispatchKeyShortcutEvent(KeyEvent event) {
        return next.dispatchKeyShortcutEvent(event);
    }

    @Override
    public boolean dispatchTrackballEvent(MotionEvent event) {
        return next.dispatchTrackballEvent(event);
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        return next.dispatchGenericMotionEvent(event);
    }

    @Override
    public boolean dispatchPopulateAccessibilityEvent(AccessibilityEvent event) {
        return next.dispatchPopulateAccessibilityEvent(event);
    }

    @Nullable
    @Override
    public View onCreatePanelView(int feature) {
        return next.onCreatePanelView(feature);
    }

    @Override
    public boolean onCreatePanelMenu(int feature, @NonNull Menu menu) {
        return next.onCreatePanelMenu(feature, menu);
    }

    @Override
    public boolean onPreparePanel(int feature, @Nullable View view, @NonNull Menu menu) {
        return next.onPreparePanel(feature, view, menu);
    }

    @Override
    public boolean onMenuOpened(int feature, @NonNull Menu menu) {
        return next.onMenuOpened(feature, menu);
    }

    @Override
    public boolean onMenuItemSelected(int feature, @NonNull MenuItem item) {
        return next.onMenuItemSelected(feature, item);
    }

    @Override
    public void onPanelClosed(int feature, @NonNull Menu menu) {
        next.onPanelClosed(feature, menu);
    }

    @Override
    public void onWindowAttributesChanged(LayoutParams attributes) {
        next.onWindowAttributesChanged(attributes);
    }

    @Override
    public void onContentChanged() {
        next.onContentChanged();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        next.onWindowFocusChanged(hasFocus);
    }

    @Override
    public void onAttachedToWindow() {
        next.onAttachedToWindow();
    }

    @Override
    public void onDetachedFromWindow() {
        next.onDetachedFromWindow();
    }

    @Override
    public boolean onSearchRequested() {
        return next.onSearchRequested();
    }

    @Override
    public boolean onSearchRequested(SearchEvent event) {
        return next.onSearchRequested(event);
    }

    @Nullable
    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback) {
        return next.onWindowStartingActionMode(callback);
    }

    @Nullable
    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) {
        return next.onWindowStartingActionMode(callback, type);
    }

    @Override
    public void onActionModeStarted(ActionMode mode) {
        next.onActionModeStarted(mode);
    }

    @Override
    public void onActionModeFinished(ActionMode mode) {
        next.onActionModeFinished(mode);
    }

    @Override
    public void onProvideKeyboardShortcuts(List<KeyboardShortcutGroup> shortcuts, @Nullable Menu menu, int device) {
        next.onProvideKeyboardShortcuts(shortcuts, menu, device);
    }

    @Override
    public void onPointerCaptureChanged(boolean hasCapture) {
        next.onPointerCaptureChanged(hasCapture);
    }
}
