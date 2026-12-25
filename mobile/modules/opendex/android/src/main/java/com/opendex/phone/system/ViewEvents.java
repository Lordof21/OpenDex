package com.opendex.phone.system;

import android.view.View;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.uimanager.events.Event;
import com.facebook.react.uimanager.events.EventDispatcher;

/** How a native view tells the screen around it something. */
public final class ViewEvents {
    private ViewEvents() { }

    /** {@code event}: the property's name with {@code top} in place of {@code on}. */
    public static void emit(View view, String event) {
        emit(view, event, (WritableMap) null);
    }

    /** With one field. {@code value} is text or a truth value. */
    public static void emit(View view, String event, String field, Object value) {
        WritableMap data = Arguments.createMap();
        if (value instanceof Boolean truth) data.putBoolean(field, truth);
        else data.putString(field, (String) value);
        emit(view, event, data);
    }

    /** {@code data}: its fields, or null without any. */
    public static void emit(View view, String event, @Nullable WritableMap data) {
        EventDispatcher dispatcher =
            UIManagerHelper.getEventDispatcherForReactTag(UIManagerHelper.getReactContext(view), view.getId());
        if (dispatcher == null) return;   // the screen is already going away
        dispatcher.dispatchEvent(new Said(UIManagerHelper.getSurfaceId(view), view.getId(), event, data));
    }

    private static final class Said extends Event<Said> {
        private final String name;
        @Nullable private final WritableMap data;

        Said(int surface, int view, String name, @Nullable WritableMap data) {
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

        @Nullable
        @Override
        protected WritableMap getEventData() {
            return data;
        }
    }
}
