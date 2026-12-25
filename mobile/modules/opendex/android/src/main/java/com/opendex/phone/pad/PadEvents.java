package com.opendex.phone.pad;

import android.view.View;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.opendex.phone.system.ViewEvents;
import java.util.Locale;

/** What the fingers did, as events of the view that they were on. */
public class PadEvents implements PadInput.Screen {
    private final View view;

    public PadEvents(View view) {
        this.view = view;
    }

    @Override
    public void padButton(String id) {
        ViewEvents.emit(view, "topPadButton", "id", id);
    }

    @Override
    public void padGesture(String name) {
        ViewEvents.emit(view, "topPadGesture", "name", name);
    }

    @Override
    public void padNotice(String code) {
        ViewEvents.emit(view, "topPadNotice", "code", code);
    }

    @Override
    public boolean padPinch(double ratio) {
        return false;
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
        ViewEvents.emit(view, "topAdjust", data);
    }
}
