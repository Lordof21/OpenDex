package com.opendex.phone.system;

import android.content.Context;
import android.graphics.Rect;
import android.view.View;
import java.util.List;

/**
 * Keeps the system's back gesture out of its own place, and only there. The system goes by where a view is: when this one is taken
 * away or moves, so does what it kept.
 */
final class EdgeView extends View {
    EdgeView(Context context) {
        super(context);
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        setSystemGestureExclusionRects(List.of(new Rect(0, 0, width, height)));
    }
}
