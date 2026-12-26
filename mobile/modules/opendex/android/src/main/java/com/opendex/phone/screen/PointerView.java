package com.opendex.phone.screen;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;
import androidx.core.graphics.PathParser;
import com.opendex.phone.link.Wire.Cursor;

/**
 * The PC's pointer over the picture. It comes by a shorter way than the picture, so it is where the finger wants it
 * before the picture shows what it has done.
 */
final class PointerView extends View {
    private static final int SIDE_DP = 24;

    /** On a field of 24 by 24, in black with a white border. {@code x}, {@code y} is the point that clicks. */
    private enum Shape {
        ARROW("M5,3 L5,19 L9,15.2 L11.6,21 L14.2,19.9 L11.7,14.2 L17,14.2 Z", 5, 3, 0),
        HAND("M9,3.5 a1.5,1.5 0 0 1 3,0 V10 l5.6,1.2 a2,2 0 0 1 1.6,2.2 L18.4,19 a3,3 0 0 1 -3,2.6 H11.6"
            + " a3,3 0 0 1 -2.4,-1.2 L4.6,14.2 a1.5,1.5 0 0 1 2.2,-2 L9,14 Z", 10.5f, 2, 0),
        TEXT("M8,3 H11 L12,4 L13,3 H16 V5 H13.4 L13,5.6 V18.4 L13.4,19 H16 V21 H13 L12,20 L11,21 H8 V19 H10.6"
            + " L11,18.4 V5.6 L10.6,5 H8 Z", 12, 12, 0),
        WIDE("M2,12 L7,7 V10.5 H17 V7 L22,12 L17,17 V13.5 H7 V17 Z", 12, 12, 0),
        HIGH(WIDE.path, 12, 12, 90),
        FALLING(WIDE.path, 12, 12, 45),
        RISING(WIDE.path, 12, 12, -45),
        MOVE("M12,2 L15.5,5.5 H13 V11 H18.5 V8.5 L22,12 L18.5,15.5 V13 H13 V18.5 H15.5 L12,22 L8.5,18.5 H11 V13 H5.5"
            + " V15.5 L2,12 L5.5,8.5 V11 H11 V5.5 H8.5 Z", 12, 12, 0),
        BUSY("M6,3 H18 V5 C18,9 14,10.5 14,12 C14,13.5 18,15 18,19 V21 H6 V19 C6,15 10,13.5 10,12 C10,10.5 6,9 6,5 Z",
            12, 12, 0),
        FORBIDDEN("M12,3 a9,9 0 1 0 0.01,0 Z M7.5,6.4 L17.6,16.5 A7,7 0 0 0 7.5,6.4 Z M6.4,7.5 A7,7 0 0 0 16.5,17.6 Z",
            12, 12, 0);

        final String path;
        final float x;
        final float y;
        final float turn;

        Shape(String path, float x, float y, float turn) {
            this.path = path;
            this.x = x;
            this.y = y;
            this.turn = turn;
        }
    }

    /** By the protocol's numbers; every other one is the arrow. */
    private static final Shape[] SHAPES = Shape.values();

    private float unit;                        // pixels per step of the field
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private Shape shape = Shape.ARROW;
    private Path path = PathParser.createPathFromPathData(shape.path);

    PointerView(Context context) {
        super(context);
        paint.setStrokeWidth(1.5f);
        paint.setStrokeJoin(Paint.Join.ROUND);
        setVisibility(INVISIBLE);
        measure();
    }

    private void measure() {
        unit = getResources().getDisplayMetrics().density * SIDE_DP / 24;
        int side = Math.round(24 * unit);
        layout(0, 0, side, side);
    }

    @Override
    protected void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        measure();
        invalidate();
    }

    /** {@code x}, {@code y}: pixels of the view around it. */
    void show(Cursor cursor, double x, double y) {
        Shape next = cursor.shape() < SHAPES.length ? SHAPES[cursor.shape()] : Shape.ARROW;
        if (next != shape) {
            shape = next;
            path = PathParser.createPathFromPathData(shape.path);
            invalidate();
        }
        setTranslationX((float) x - shape.x * unit);
        setTranslationY((float) y - shape.y * unit);
        setVisibility(VISIBLE);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        canvas.scale(unit, unit);
        canvas.rotate(shape.turn, 12, 12);
        paint.setStyle(Paint.Style.STROKE);
        paint.setColor(Color.WHITE);
        canvas.drawPath(path, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.BLACK);
        canvas.drawPath(path, paint);
    }
}
