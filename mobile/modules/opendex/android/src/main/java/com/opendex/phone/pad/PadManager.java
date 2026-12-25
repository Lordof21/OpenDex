package com.opendex.phone.pad;

import android.view.View;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.uimanager.SimpleViewManager;

/** The properties that every view with a {@link PadInput} has. Their names are those of the generated interfaces. */
public abstract class PadManager<T extends View> extends SimpleViewManager<T> {
    protected abstract PadInput input(T view);

    /** Called once after a batch of properties. */
    @Override
    protected void onAfterUpdateTransaction(@NonNull T view) {
        super.onAfterUpdateTransaction(view);
        input(view).settingsChanged();
    }

    public void setEnabled(T view, boolean value) {
        input(view).settings.enabled = value;
    }

    public void setPointerSpeed(T view, float value) {
        input(view).settings.pointerSpeed = value;
    }

    public void setScrollSpeed(T view, float value) {
        input(view).settings.scrollSpeed = value;
    }

    public void setScrollNatural(T view, boolean value) {
        input(view).settings.scrollNatural = value;
    }

    public void setHaptics(T view, boolean value) {
        input(view).settings.haptics = value;
    }

    public void setLinear(T view, boolean value) {
        input(view).settings.linear = value;
    }

    public void setTapDrag(T view, boolean value) {
        input(view).settings.tapDrag = value;
    }

    public void setDragLock(T view, boolean value) {
        input(view).settings.dragLock = value;
    }

    public void setGameMode(T view, boolean value) {
        input(view).settings.gameMode = value;
    }

    public void setSideStrip(T view, @Nullable String value) {
        input(view).settings.sideStrip = value == null ? "off" : value;
    }

    public void setThreeTap(T view, @Nullable String value) {
        input(view).settings.threeTap = value == null ? "middle" : value;
    }

    public void setAdjust(T view, @Nullable String value) {
        input(view).settings.adjust = value == null ? "" : value;
    }
}
