package com.opendex.phone.pad;

import android.view.View;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.uimanager.ViewManagerDelegate;
import com.facebook.react.uimanager.events.Event;
import com.facebook.react.uimanager.events.EventDispatcher;
import com.facebook.react.viewmanagers.OpenDexPadManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexPadManagerInterface;

/** Properties and events of src/native/PadViewNativeComponent.ts. */
public final class PadViewManager extends SimpleViewManager<PadView> implements OpenDexPadManagerInterface<PadView> {
    private final ViewManagerDelegate<PadView> delegate = new OpenDexPadManagerDelegate<>(this);
    private final PadInput.Out out;

    public PadViewManager(PadInput.Out out) {
        this.out = out;
    }

    @NonNull
    @Override
    public String getName() {
        return "OpenDexPad";
    }

    @Override
    protected ViewManagerDelegate<PadView> getDelegate() {
        return delegate;
    }

    @NonNull
    @Override
    protected PadView createViewInstance(@NonNull ThemedReactContext context) {
        return new PadView(context, out);
    }

    /** Called once after a batch of properties. */
    @Override
    protected void onAfterUpdateTransaction(@NonNull PadView view) {
        super.onAfterUpdateTransaction(view);
        view.input.settingsChanged();
    }

    @Override
    public void setEnabled(PadView view, boolean value) {
        view.input.settings.enabled = value;
    }

    @Override
    public void setPointerSpeed(PadView view, float value) {
        view.input.settings.pointerSpeed = value;
    }

    @Override
    public void setScrollSpeed(PadView view, float value) {
        view.input.settings.scrollSpeed = value;
    }

    @Override
    public void setScrollNatural(PadView view, boolean value) {
        view.input.settings.scrollNatural = value;
    }

    @Override
    public void setHaptics(PadView view, boolean value) {
        view.input.settings.haptics = value;
    }

    @Override
    public void setLinear(PadView view, boolean value) {
        view.input.settings.linear = value;
    }

    @Override
    public void setTapDrag(PadView view, boolean value) {
        view.input.settings.tapDrag = value;
    }

    @Override
    public void setDragLock(PadView view, boolean value) {
        view.input.settings.dragLock = value;
    }

    @Override
    public void setGameMode(PadView view, boolean value) {
        view.input.settings.gameMode = value;
    }

    @Override
    public void setSideStrip(PadView view, @Nullable String value) {
        view.input.settings.sideStrip = value == null ? "off" : value;
    }

    @Override
    public void setThreeTap(PadView view, @Nullable String value) {
        view.input.settings.threeTap = value == null ? "middle" : value;
    }

    @Override
    public void setButtons(PadView view, @Nullable String value) {
        view.input.settings.buttons = value == null ? "" : value;
    }

    /** Tells the screen one thing. {@code value} is text or a truth value. */
    static void emit(View view, String event, String field, Object value) {
        EventDispatcher dispatcher =
            UIManagerHelper.getEventDispatcherForReactTag(UIManagerHelper.getReactContext(view), view.getId());
        if (dispatcher == null) return;   // the screen is already going away
        WritableMap data = Arguments.createMap();
        if (value instanceof Boolean truth) data.putBoolean(field, truth);
        else data.putString(field, (String) value);
        dispatcher.dispatchEvent(new Said(UIManagerHelper.getSurfaceId(view), view.getId(), event, data));
    }

    private static final class Said extends Event<Said> {
        private final String name;
        private final WritableMap data;

        Said(int surface, int view, String name, WritableMap data) {
            super(surface, view);
            this.name = name;
            this.data = data;
        }

        @NonNull
        @Override
        public String getEventName() {
            return name;
        }

        @Override
        public boolean canCoalesce() {
            return false;   // two taps are two taps
        }

        @Override
        protected WritableMap getEventData() {
            return data;
        }
    }
}
